import { useEffect, useState } from 'react';
import { ChevronLeft, ChevronRight, Crop, Loader2 } from 'lucide-react';
import Dropzone from '../Dropzone';
import ResultView from '../ResultView';
import {
  createSamplePdf,
  cropPdf,
  formatBytes,
  renderPdfPages,
  triggerDownload,
} from '../../utils/pdfEngine';

export default function CropTool({
  tool,
  initialFile,
  onConsumeInitial,
  onChainToTool,
  notify,
}) {
  const [file, setFile] = useState(null);
  const [pages, setPages] = useState([]);
  const [pageIndex, setPageIndex] = useState(0);
  const [loading, setLoading] = useState(false);

  const [top, setTop] = useState(0.06);
  const [bottom, setBottom] = useState(0.06);
  const [left, setLeft] = useState(0.06);
  const [right, setRight] = useState(0.06);
  const [applyAllPages, setApplyAllPages] = useState(true);

  const [processing, setProcessing] = useState(false);
  const [result, setResult] = useState(null);

  const loadFile = async (pdfFile) => {
    if (!pdfFile) return;
    setLoading(true);
    setFile(pdfFile);
    try {
      const rendered = await renderPdfPages(pdfFile, { targetWidth: 500 });
      setPages(rendered);
      setPageIndex(0);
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

  const handleCrop = async () => {
    setProcessing(true);
    try {
      const res = await cropPdf(file, {
        top,
        right,
        bottom,
        left,
        targetPage: pageIndex + 1,
        applyAllPages,
      });
      setResult(res);
      triggerDownload(res.blob, res.filename);
    } catch (err) {
      notify(err.message || 'Error al recortar el PDF.', 'error');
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
          setPages([]);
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

  const currentPage = pages[pageIndex];

  return (
    <div className="workspace-layout">
      <div className="workspace-canvas">
        <div className="canvas-toolbar">
          <div className="canvas-meta">
            <strong>{file?.name}</strong>
            <span className="mono-chip">{pages.length} páginas</span>
            {file && <span className="mono-chip">{formatBytes(file.size)}</span>}
          </div>
          <div className="canvas-toolbar-btns">
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={() => {
                setTop(0);
                setBottom(0);
                setLeft(0);
                setRight(0);
              }}
            >
              Restablecer márgenes
            </button>
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              onClick={() => {
                setFile(null);
                setPages([]);
              }}
            >
              Cambiar archivo
            </button>
          </div>
        </div>

        {loading || !currentPage ? (
          <div className="loading-box">
            <Loader2 size={28} className="spin" />
            <span>Preparando vista de recorte...</span>
          </div>
        ) : (
          <div className="wm-preview-stage">
            <div className="wm-page-frame" id="crop-live-preview">
              <img src={currentPage.thumbnail} alt={`Página ${pageIndex + 1}`} />
              {/* Shaded cropped-out margin masks */}
              <div
                style={{
                  position: 'absolute',
                  top: 0,
                  left: 0,
                  right: 0,
                  height: `${top * 100}%`,
                  background: 'rgba(24, 24, 27, 0.45)',
                  pointerEvents: 'none',
                }}
              />
              <div
                style={{
                  position: 'absolute',
                  bottom: 0,
                  left: 0,
                  right: 0,
                  height: `${bottom * 100}%`,
                  background: 'rgba(24, 24, 27, 0.45)',
                  pointerEvents: 'none',
                }}
              />
              <div
                style={{
                  position: 'absolute',
                  top: `${top * 100}%`,
                  bottom: `${bottom * 100}%`,
                  left: 0,
                  width: `${left * 100}%`,
                  background: 'rgba(24, 24, 27, 0.45)',
                  pointerEvents: 'none',
                }}
              />
              <div
                style={{
                  position: 'absolute',
                  top: `${top * 100}%`,
                  bottom: `${bottom * 100}%`,
                  right: 0,
                  width: `${right * 100}%`,
                  background: 'rgba(24, 24, 27, 0.45)',
                  pointerEvents: 'none',
                }}
              />
              {/* Visible keep-area outline */}
              <div
                style={{
                  position: 'absolute',
                  top: `${top * 100}%`,
                  right: `${right * 100}%`,
                  bottom: `${bottom * 100}%`,
                  left: `${left * 100}%`,
                  border: '2px dashed var(--brand)',
                  pointerEvents: 'none',
                }}
              />
            </div>

            {pages.length > 1 && (
              <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  disabled={pageIndex === 0}
                  onClick={() => setPageIndex((i) => Math.max(0, i - 1))}
                >
                  <ChevronLeft size={15} />
                  Anterior
                </button>
                <span className="mono-chip">
                  Página {pageIndex + 1} / {pages.length}
                </span>
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  disabled={pageIndex === pages.length - 1}
                  onClick={() => setPageIndex((i) => Math.min(pages.length - 1, i + 1))}
                >
                  Siguiente
                  <ChevronRight size={15} />
                </button>
              </div>
            )}
          </div>
        )}
      </div>

      <aside className="workspace-sidebar">
        <div className="sidebar-body">
          <h2 className="sidebar-title">Márgenes de recorte</h2>

          {[
            { label: 'Superior', val: top, set: setTop },
            { label: 'Inferior', val: bottom, set: setBottom },
            { label: 'Izquierdo', val: left, set: setLeft },
            { label: 'Derecho', val: right, set: setRight },
          ].map((m) => (
            <div key={m.label} className="field-group">
              <label className="field-label">
                <span>{m.label}</span>
                <span className="mono-chip">{Math.round(m.val * 100)}%</span>
              </label>
              <input
                type="range"
                className="range-input"
                min={0}
                max={0.4}
                step={0.01}
                value={m.val}
                onChange={(e) => m.set(parseFloat(e.target.value))}
              />
            </div>
          ))}

          <label className="checkbox-row">
            <input
              type="checkbox"
              checked={applyAllPages}
              onChange={(e) => setApplyAllPages(e.target.checked)}
            />
            <span>Aplicar recorte a todas las páginas</span>
          </label>
        </div>

        <div className="sidebar-footer">
          <button
            id="run-crop-btn"
            type="button"
            className="btn btn-primary btn-lg btn-full"
            disabled={processing}
            onClick={handleCrop}
          >
            {processing ? (
              <>
                <Loader2 size={18} className="spin" />
                Recortando PDF...
              </>
            ) : (
              <>
                <Crop size={18} />
                Recortar PDF
              </>
            )}
          </button>
        </div>
      </aside>
    </div>
  );
}
