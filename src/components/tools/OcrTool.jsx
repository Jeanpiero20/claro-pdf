import { useEffect, useState } from 'react';
import { Loader2, ScanText, Server } from 'lucide-react';
import Dropzone from '../Dropzone';
import ResultView from '../ResultView';
import { ocrPdfServer } from '../../utils/apiClient';
import {
  createSampleScannedPdf,
  formatBytes,
  inspectPdfSummary,
  triggerDownload,
} from '../../utils/pdfEngine';

export default function OcrTool({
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
  const [language, setLanguage] = useState('spa'); // 'spa' | 'eng' | 'spa+eng'
  const [deskew, setDeskew] = useState(true);
  const [forceOcr, setForceOcr] = useState(false);
  const [processing, setProcessing] = useState(false);
  const [result, setResult] = useState(null);

  const engineReady = Boolean(backendStatus?.online && backendStatus?.engines?.ocr);

  const loadFile = async (pdfFile) => {
    if (!pdfFile) return;
    setLoadingFile(true);
    setFile(pdfFile);
    try {
      const info = await inspectPdfSummary(pdfFile);
      setSummary(info);
    } catch (err) {
      notify(`No se pudo leer el PDF: ${err.message}`, 'error');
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
      const scanned = await createSampleScannedPdf();
      await loadFile(scanned);
    } catch (err) {
      notify(err.message, 'error');
    } finally {
      setLoadingFile(false);
    }
  };

  const handleRunOcr = async () => {
    if (!file) return;
    setProcessing(true);
    try {
      const res = await ocrPdfServer(file, { language, deskew, forceOcr });
      setResult(res);
      triggerDownload(res.blob, res.filename);
    } catch (err) {
      notify(err.message || 'Error al ejecutar OCR en el documento.', 'error');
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
        onLoadSample={engineReady ? handleLoadSample : undefined}
        sampleLabel="Cargar PDF escaneado de ejemplo"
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
            <span>Cargando documento escaneado...</span>
          </div>
        ) : (
          <div className="wm-preview-stage">
            <div className="thumb-card" style={{ maxWidth: 300, width: '100%' }}>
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
                <span className="thumb-meta">Listo para reconocimiento óptico (OCR)</span>
              </div>
            </div>
          </div>
        )}
      </div>

      <aside className="workspace-sidebar">
        <div className="sidebar-body">
          <h2 className="sidebar-title">Configuración OCR</h2>

          <div className="field-group">
            <label className="field-label" htmlFor="ocr-lang-select">
              Idioma del documento
            </label>
            <select
              id="ocr-lang-select"
              className="select-input"
              value={language}
              onChange={(e) => setLanguage(e.target.value)}
            >
              <option value="spa">Español</option>
              <option value="eng">Inglés (English)</option>
              <option value="spa+eng">Español + Inglés</option>
            </select>
          </div>

          <label className="checkbox-row">
            <input
              type="checkbox"
              checked={deskew}
              onChange={(e) => setDeskew(e.target.checked)}
            />
            <span>Enderezar páginas inclinadas automáticamente</span>
          </label>

          <label className="checkbox-row">
            <input
              type="checkbox"
              checked={forceOcr}
              onChange={(e) => setForceOcr(e.target.checked)}
            />
            <span>Forzar OCR incluso en páginas que ya tienen texto</span>
          </label>

          <div className="info-box" style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontWeight: 600, color: 'var(--ink-primary)' }}>
              <Server size={15} />
              Motor: OCRmyPDF + Tesseract 5
            </div>
            <span>
              Añade una capa de texto invisible exacta sobre las imágenes escaneadas para poder
              buscar, copiar texto o convertir luego a Word.
            </span>
          </div>

          {!engineReady && (
            <div
              className="info-box"
              style={{ borderColor: '#fecaca', background: '#fef2f2', color: '#991b1b' }}
            >
              El motor OCR del backend no está disponible en este momento.
            </div>
          )}
        </div>

        <div className="sidebar-footer">
          <button
            id="run-ocr-btn"
            type="button"
            className="btn btn-primary btn-lg btn-full"
            disabled={processing || !summary || !engineReady}
            onClick={handleRunOcr}
          >
            {processing ? (
              <>
                <Loader2 size={18} className="spin" />
                Reconociendo texto (OCR)...
              </>
            ) : (
              <>
                <ScanText size={18} />
                Aplicar OCR al PDF
              </>
            )}
          </button>
        </div>
      </aside>
    </div>
  );
}
