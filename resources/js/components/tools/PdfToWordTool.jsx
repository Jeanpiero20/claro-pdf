import { useEffect, useState } from 'react';
import { FileOutput, Loader2, Server } from 'lucide-react';
import Dropzone from '../Dropzone';
import ResultView from '../ResultView';
import { convertPdfToWord } from '../../utils/apiClient';
import {
  createSamplePdf,
  formatBytes,
  inspectPdfSummary,
  triggerDownload,
} from '../../utils/pdfEngine';

export default function PdfToWordTool({
  tool,
  backendStatus,
  initialFile,
  onConsumeInitial,
  onChainToTool,
  notify,
}) {
  const [file, setFile] = useState(null);
  const [summary, setSummary] = useState(null);
  const [loadingFile, setLoadingFile] = useState(false);
  const [processing, setProcessing] = useState(false);
  const [result, setResult] = useState(null);

  const engineReady = Boolean(backendStatus?.online && backendStatus?.engines?.pdf2docx);

  const loadFile = async (pdfFile) => {
    if (!pdfFile) return;
    setLoadingFile(true);
    setFile(pdfFile);
    try {
      const info = await inspectPdfSummary(pdfFile);
      setSummary(info);
    } catch (err) {
      notify(`No se pudo abrir el PDF: ${err.message}`, 'error');
      setFile(null);
    } finally {
      setLoadingFile(false);
    }
  };

  useEffect(() => {
    if (initialFile) {
      loadFile(initialFile);
      onConsumeInitial();
    }
  }, [initialFile]);

  const handleLoadSample = async () => {
    setLoadingFile(true);
    try {
      const sample = await createSamplePdf(0);
      await loadFile(sample);
    } finally {
      setLoadingFile(false);
    }
  };

  const handleConvert = async () => {
    if (!file) return;
    setProcessing(true);
    try {
      const res = await convertPdfToWord(file);
      setResult(res);
      triggerDownload(res.blob, res.filename);
    } catch (err) {
      notify(err.message || 'Error al convertir PDF a Word.', 'error');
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

  if (!file && !loadingFile) {
    return (
      <Dropzone
        tool={tool}
        onFilesSelected={(files) => loadFile(files[0])}
        onLoadSample={handleLoadSample}
        sampleLabel="Cargar PDF de ejemplo"
        loadingSample={loadingFile}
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
              className="btn btn-ghost btn-sm"
              onClick={() => {
                setFile(null);
                setSummary(null);
              }}
            >
              Cambiar archivo
            </button>
          </div>
        </div>

        {loadingFile || !summary ? (
          <div className="loading-box">
            <Loader2 size={28} className="spin" />
            <span>Analizando páginas del PDF...</span>
          </div>
        ) : (
          <div className="wm-preview-stage">
            <div className="thumb-card" style={{ maxWidth: 280, width: '100%' }}>
              <div className="thumb-preview-wrap">
                <img
                  src={summary.thumbnail}
                  alt={`Vista previa de ${file.name}`}
                  className="thumb-preview-img"
                />
                <span className="thumb-badge-index">{summary.pageCount} págs.</span>
              </div>
              <div className="thumb-info">
                <span className="thumb-title" title={file.name}>
                  {file.name}
                </span>
                <span className="thumb-meta">Salida editable: Word (.docx)</span>
              </div>
            </div>
          </div>
        )}
      </div>

      <aside className="workspace-sidebar">
        <div className="sidebar-body">
          <h2 className="sidebar-title">PDF a Word (.docx)</h2>

          <div className="info-box" style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontWeight: 600, color: 'var(--ink-primary)' }}>
              <Server size={15} />
              Motor: pdf2docx + PyMuPDF
            </div>
            <span>
              Reconstruye párrafos, títulos, tablas e imágenes en un documento{' '}
              <strong>.docx</strong> totalmente editable, sin marcas de agua y con borrado
              automático inmediato.
            </span>
          </div>

          {!engineReady && (
            <div
              className="info-box"
              style={{ borderColor: '#fecaca', background: '#fef2f2', color: '#991b1b' }}
            >
              {backendStatus?.online
                ? 'Falta el motor Python pdf2docx en el servidor. Instala scripts/requirements.txt en scripts/.venv para convertir a Word.'
                : 'El servidor Laravel de conversión no responde en este momento.'}
            </div>
          )}
        </div>

        <div className="sidebar-footer">
          <button
            id="run-pdf2word-btn"
            type="button"
            className="btn btn-primary btn-lg btn-full"
            disabled={processing || !summary || !engineReady}
            onClick={handleConvert}
          >
            {processing ? (
              <>
                <Loader2 size={18} className="spin" />
                Generando documento Word...
              </>
            ) : (
              <>
                <FileOutput size={18} />
                Convertir a Word (.docx)
              </>
            )}
          </button>
        </div>
      </aside>
    </div>
  );
}
