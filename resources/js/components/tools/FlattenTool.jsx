import { useEffect, useState } from 'react';
import { Layers, Loader2 } from 'lucide-react';
import Dropzone from '../Dropzone';
import ResultView from '../ResultView';
import {
  createSamplePdf,
  flattenPdf,
  formatBytes,
  inspectPdfSummary,
  triggerDownload,
} from '../../utils/pdfEngine';

export default function FlattenTool({
  tool,
  initialFile,
  onConsumeInitial,
  onChainToTool,
  notify,
}) {
  const [file, setFile] = useState(null);
  const [summary, setSummary] = useState(null);
  const [loading, setLoading] = useState(false);
  const [fullVisualFlatten, setFullVisualFlatten] = useState(true);
  const [processing, setProcessing] = useState(false);
  const [result, setResult] = useState(null);

  const loadFile = async (pdfFile) => {
    if (!pdfFile) return;
    setLoading(true);
    setFile(pdfFile);
    try {
      const info = await inspectPdfSummary(pdfFile);
      setSummary(info);
    } catch (err) {
      notify(`No se pudo cargar el PDF: ${err.message}`, 'error');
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

  const handleApply = async () => {
    setProcessing(true);
    try {
      const res = await flattenPdf(file, { fullVisualFlatten });
      setResult(res);
      triggerDownload(res.blob, res.filename);
    } catch (err) {
      notify(err.message || 'Error al aplanar el PDF.', 'error');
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
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => { setFile(null); setSummary(null); }}>
              Cambiar archivo
            </button>
          </div>
        </div>

        {loading || !summary ? (
          <div className="loading-box">
            <Loader2 size={28} className="spin" />
            <span>Analizando capas del PDF...</span>
          </div>
        ) : (
          <div className="wm-preview-stage">
            <div className="thumb-card" style={{ maxWidth: 280, width: '100%' }}>
              <div className="thumb-preview-wrap">
                <img src={summary.thumbnail} alt={file.name} className="thumb-preview-img" />
                <span className="thumb-badge-index">{summary.pageCount} págs.</span>
              </div>
              <div className="thumb-info">
                <span className="thumb-title">{file.name}</span>
                <span className="thumb-meta">Bloquear formularios y anotaciones</span>
              </div>
            </div>
          </div>
        )}
      </div>

      <aside className="workspace-sidebar">
        <div className="sidebar-body">
          <h2 className="sidebar-title">Aplanar PDF (Flatten)</h2>

          <div className="level-list">
            <button
              type="button"
              className={`level-card ${fullVisualFlatten ? 'active' : ''}`}
              onClick={() => setFullVisualFlatten(true)}
            >
              <div className="level-card-head">
                <strong>Aplanado completo (Todas las capas)</strong>
                <span className="mono-chip">Máx. bloqueo</span>
              </div>
              <p>
                Funde formularios, firmas y comentarios en páginas inmutables para que nadie pueda
                mover ni editar ningún elemento.
              </p>
            </button>

            <button
              type="button"
              className={`level-card ${!fullVisualFlatten ? 'active' : ''}`}
              onClick={() => setFullVisualFlatten(false)}
            >
              <div className="level-card-head">
                <strong>Solo campos de formulario</strong>
                <span className="mono-chip">Vectorial</span>
              </div>
              <p>
                Bloquea los campos rellenables del PDF manteniendo intacto todo el texto vectorial
                seleccionable.
              </p>
            </button>
          </div>
        </div>

        <div className="sidebar-footer">
          <button id="run-flatten-btn" type="button" className="btn btn-primary btn-lg btn-full" disabled={processing} onClick={handleApply}>
            {processing ? (
              <><Loader2 size={18} className="spin" /> Aplanando PDF...</>
            ) : (
              <><Layers size={18} /> Aplanar PDF</>
            )}
          </button>
        </div>
      </aside>
    </div>
  );
}
