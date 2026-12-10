import { useEffect, useState } from 'react';
import { Eraser, FileCog, Loader2, Save } from 'lucide-react';
import Dropzone from '../Dropzone';
import ResultView from '../ResultView';
import {
  createSamplePdf,
  formatBytes,
  inspectPdfMetadata,
  inspectPdfSummary,
  triggerDownload,
  updatePdfMetadata,
} from '../../utils/pdfEngine';

export default function MetadataTool({
  tool,
  initialFile,
  onConsumeInitial,
  onChainToTool,
  notify,
}) {
  const [file, setFile] = useState(null);
  const [summary, setSummary] = useState(null);
  const [meta, setMeta] = useState({
    title: '',
    author: '',
    subject: '',
    keywords: '',
    creator: '',
    producer: '',
  });
  const [loading, setLoading] = useState(false);
  const [processing, setProcessing] = useState(false);
  const [result, setResult] = useState(null);

  const loadFile = async (pdfFile) => {
    if (!pdfFile) return;
    setLoading(true);
    setFile(pdfFile);
    try {
      const [info, docMeta] = await Promise.all([
        inspectPdfSummary(pdfFile),
        inspectPdfMetadata(pdfFile),
      ]);
      setSummary(info);
      setMeta({
        title: docMeta.title,
        author: docMeta.author,
        subject: docMeta.subject,
        keywords: docMeta.keywords,
        creator: docMeta.creator,
        producer: docMeta.producer,
      });
    } catch (err) {
      notify(`No se pudo leer el PDF: ${err.message}`, 'error');
      setFile(null);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (initialFile) {
      loadFile(initialFile);
      onConsumeInitial();
    }
  }, [initialFile]);

  const handleLoadSample = async () => {
    setLoading(true);
    try {
      const sample = await createSamplePdf(0);
      await loadFile(sample);
    } finally {
      setLoading(false);
    }
  };

  const handleSave = async (overrideMeta = null) => {
    setProcessing(true);
    try {
      const res = await updatePdfMetadata(file, overrideMeta || meta);
      setResult(res);
      triggerDownload(res.blob, res.filename);
    } catch (err) {
      notify(err.message || 'Error al guardar metadatos.', 'error');
    } finally {
      setProcessing(false);
    }
  };

  if (result) {
    return (
      <ResultView
        result={result}
        currentToolId={tool.id}
        onReset={() => {
          setResult(null);
          setFile(null);
          setSummary(null);
        }}
        onChainToTool={onChainToTool}
      />
    );
  }

  if (!file && !loading) {
    return (
      <Dropzone
        tool={tool}
        onFilesSelected={(files) => loadFile(files[0])}
        onLoadSample={handleLoadSample}
        sampleLabel="Cargar PDF de ejemplo"
        loadingSample={loading}
      />
    );
  }

  return (
    <div className="workspace-layout">
      <div className="workspace-canvas">
        <div className="canvas-toolbar">
          <div className="canvas-meta">
            <strong>{file?.name}</strong>
            {summary && <span className="mono-chip">{summary.pageCount} páginas</span>}
            {file && <span className="mono-chip">{formatBytes(file.size)}</span>}
          </div>
          <div className="canvas-toolbar-btns">
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={() => {
                const empty = { title: '', author: '', subject: '', keywords: '', creator: '', producer: '' };
                setMeta(empty);
                notify('Campos limpiados. Pulsa Guardar para anonimizar el PDF.');
              }}
            >
              <Eraser size={14} /> Anonimizar (vaciar todo)
            </button>
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => { setFile(null); setSummary(null); }}>
              Cambiar archivo
            </button>
          </div>
        </div>

        {loading ? (
          <div className="loading-box">
            <Loader2 size={28} className="spin" />
            <span>Leyendo propiedades del PDF...</span>
          </div>
        ) : (
          <div className="text-page-card" style={{ maxWidth: 680, width: '100%', margin: '0 auto', padding: 24 }}>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))', gap: 16 }}>
              {[
                { key: 'title', label: 'Título del documento', ph: 'Ej: Contrato de Servicios 2026' },
                { key: 'author', label: 'Autor', ph: 'Ej: Departamento Legal' },
                { key: 'subject', label: 'Asunto / Descripción', ph: 'Ej: Propuesta técnica' },
                { key: 'keywords', label: 'Palabras clave (separadas por coma)', ph: 'Ej: contrato, 2026, firma' },
                { key: 'creator', label: 'Aplicación creadora', ph: 'Ej: ClaroPDF' },
                { key: 'producer', label: 'Productor PDF', ph: 'Ej: ClaroPDF Engine' },
              ].map((field) => (
                <div key={field.key} className="field-group">
                  <label className="field-label" htmlFor={`meta-${field.key}`}>{field.label}</label>
                  <input
                    id={`meta-${field.key}`}
                    type="text"
                    className="text-input"
                    placeholder={field.ph}
                    value={meta[field.key]}
                    onChange={(e) => setMeta((prev) => ({ ...prev, [field.key]: e.target.value }))}
                  />
                </div>
              ))}
            </div>
          </div>
        )}
      </div>

      <aside className="workspace-sidebar">
        <div className="sidebar-body">
          <h2 className="sidebar-title">Propiedades del PDF</h2>
          <div className="info-box">
            Inspecciona o edita los metadatos internos del archivo (Título, Autor, Asunto, Palabras
            clave) o límpialos por completo para compartir un PDF anónimo sin rastros de autoría.
          </div>
        </div>

        <div className="sidebar-footer">
          <button
            id="run-metadata-clean-btn"
            type="button"
            className="btn btn-secondary btn-full"
            disabled={processing}
            onClick={() => handleSave({ title: '', author: '', subject: '', keywords: '', creator: '', producer: '' })}
          >
            <Eraser size={16} /> Limpiar y anonimizar ahora
          </button>
          <button
            id="run-metadata-btn"
            type="button"
            className="btn btn-primary btn-lg btn-full"
            disabled={processing}
            onClick={() => handleSave()}
          >
            {processing ? (
              <><Loader2 size={18} className="spin" /> Guardando...</>
            ) : (
              <><Save size={18} /> Guardar propiedades</>
            )}
          </button>
        </div>
      </aside>
    </div>
  );
}
