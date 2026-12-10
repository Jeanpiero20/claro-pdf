import { useEffect, useState } from 'react';
import { FileSpreadsheet, Loader2, Server } from 'lucide-react';
import Dropzone from '../Dropzone';
import ResultView from '../ResultView';
import { convertPdfToExcel } from '../../utils/apiClient';
import {
  createSampleScannedTablePdf,
  formatBytes,
  inspectPdfSummary,
  triggerDownload,
} from '../../utils/pdfEngine';

export default function ScanToExcelTool({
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
  const [language, setLanguage] = useState('spa');
  const [processing, setProcessing] = useState(false);
  const [result, setResult] = useState(null);

  const engineReady = Boolean(
    backendStatus?.online && backendStatus?.engines?.ocr && backendStatus?.engines?.excel
  );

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
      const sample = await createSampleScannedTablePdf();
      await loadFile(sample);
    } finally {
      setLoadingFile(false);
    }
  };

  const handleExtract = async () => {
    if (!file) return;
    setProcessing(true);
    try {
      const res = await convertPdfToExcel(file, { useOcr: 'always', language });
      setResult(res);
      triggerDownload(res.blob, res.filename);
    } catch (err) {
      notify(err.message || 'No se pudieron extraer los datos de la imagen a Excel.', 'error');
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
        sampleLabel="Cargar tabla escaneada (solo imagen) de ejemplo"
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
            <span>Cargando PDF escaneado...</span>
          </div>
        ) : (
          <div className="wm-preview-stage">
            <div className="thumb-card" style={{ maxWidth: 360, width: '100%' }}>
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
                <span className="thumb-meta">OCR Tesseract → Hoja Excel (.xlsx)</span>
              </div>
            </div>
          </div>
        )}
      </div>

      <aside className="workspace-sidebar">
        <div className="sidebar-body">
          <h2 className="sidebar-title">PDF Escaneado a Excel</h2>

          <div className="field-group">
            <label className="field-label" htmlFor="ocr-excel-lang">
              Idioma de los datos
            </label>
            <select
              id="ocr-excel-lang"
              className="select-input"
              value={language}
              onChange={(e) => setLanguage(e.target.value)}
            >
              <option value="spa">Español</option>
              <option value="eng">Inglés (English)</option>
              <option value="spa+eng">Español + Inglés</option>
            </select>
          </div>

          <div className="info-box" style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontWeight: 600, color: 'var(--ink-primary)' }}>
              <Server size={15} />
              Pipeline: Tesseract OCR + Tablas → Excel
            </div>
            <span>
              Lee PDFs que son fotos o escaneos (sin texto seleccionable), endereza la página,
              reconoce los caracteres con OCR y organiza filas y columnas en un archivo{' '}
              <strong>.xlsx</strong> editable.
            </span>
          </div>

          {!engineReady && (
            <div
              className="info-box"
              style={{ borderColor: '#fecaca', background: '#fef2f2', color: '#991b1b' }}
            >
              El motor OCR + Excel del backend no está disponible en este momento.
            </div>
          )}
        </div>

        <div className="sidebar-footer">
          <button
            id="run-ocr-excel-btn"
            type="button"
            className="btn btn-primary btn-lg btn-full"
            disabled={processing || !summary || !engineReady}
            onClick={handleExtract}
          >
            {processing ? (
              <>
                <Loader2 size={18} className="spin" />
                Reconociendo tabla (OCR)...
              </>
            ) : (
              <>
                <FileSpreadsheet size={18} />
                Extraer datos a Excel (.xlsx)
              </>
            )}
          </button>
        </div>
      </aside>
    </div>
  );
}
