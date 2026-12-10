import { useEffect, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight, EyeOff, Loader2, Trash2 } from 'lucide-react';
import Dropzone from '../Dropzone';
import ResultView from '../ResultView';
import {
  createSamplePdf,
  formatBytes,
  redactPdf,
  renderPdfPages,
  triggerDownload,
} from '../../utils/pdfEngine';

export default function RedactTool({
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

  const [boxesByPage, setBoxesByPage] = useState({});
  const [draftBox, setDraftBox] = useState(null);
  const [processing, setProcessing] = useState(false);
  const [result, setResult] = useState(null);

  const frameRef = useRef(null);
  const startPtRef = useRef(null);

  const loadFile = async (pdfFile) => {
    if (!pdfFile) return;
    setLoading(true);
    setFile(pdfFile);
    setBoxesByPage({});
    try {
      const rendered = await renderPdfPages(pdfFile, { targetWidth: 520 });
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

  const getRelPoint = (e) => {
    const rect = frameRef.current.getBoundingClientRect();
    return {
      x: Math.min(1, Math.max(0, (e.clientX - rect.left) / rect.width)),
      y: Math.min(1, Math.max(0, (e.clientY - rect.top) / rect.height)),
    };
  };

  const onPointerDown = (e) => {
    if (!frameRef.current) return;
    frameRef.current.setPointerCapture(e.pointerId);
    const pt = getRelPoint(e);
    startPtRef.current = pt;
    setDraftBox({ x: pt.x, y: pt.y, w: 0, h: 0 });
  };

  const onPointerMove = (e) => {
    if (!startPtRef.current || !frameRef.current) return;
    const pt = getRelPoint(e);
    const sx = startPtRef.current.x;
    const sy = startPtRef.current.y;
    setDraftBox({
      x: Math.min(sx, pt.x),
      y: Math.min(sy, pt.y),
      w: Math.abs(pt.x - sx),
      h: Math.abs(pt.y - sy),
    });
  };

  const onPointerUp = () => {
    if (!startPtRef.current) return;
    const finalBox = draftBox;
    startPtRef.current = null;
    setDraftBox(null);

    if (finalBox && finalBox.w > 0.015 && finalBox.h > 0.01) {
      const pageNum = pageIndex + 1;
      setBoxesByPage((prev) => ({
        ...prev,
        [pageNum]: [...(prev[pageNum] || []), { ...finalBox, id: `${Date.now()}-${Math.random()}` }],
      }));
    }
  };

  const totalBoxes = Object.values(boxesByPage).reduce((sum, arr) => sum + arr.length, 0);
  const currentPageNum = pageIndex + 1;
  const currentBoxes = boxesByPage[currentPageNum] || [];

  const handleApply = async () => {
    if (totalBoxes === 0) {
      notify('Dibuja al menos una zona negra sobre los datos que quieras censurar.', 'error');
      return;
    }
    setProcessing(true);
    try {
      const res = await redactPdf(file, boxesByPage);
      setResult(res);
      triggerDownload(res.blob, res.filename);
    } catch (err) {
      notify(err.message || 'Error al censurar el PDF.', 'error');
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
          setBoxesByPage({});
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
            <span className="mono-chip">{totalBoxes} zonas marcadas</span>
            {file && <span className="mono-chip">{formatBytes(file.size)}</span>}
          </div>
          <div className="canvas-toolbar-btns">
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              disabled={currentBoxes.length === 0}
              onClick={() =>
                setBoxesByPage((prev) => ({
                  ...prev,
                  [currentPageNum]: [],
                }))
              }
            >
              Limpiar página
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
            <span>Preparando páginas...</span>
          </div>
        ) : (
          <div className="wm-preview-stage">
            <div
              ref={frameRef}
              id="redact-page-preview"
              className="sig-page-frame"
              onPointerDown={onPointerDown}
              onPointerMove={onPointerMove}
              onPointerUp={onPointerUp}
            >
              <img src={currentPage.thumbnail} alt={`Página ${currentPageNum}`} />

              {currentBoxes.map((b, i) => (
                <div
                  key={b.id}
                  style={{
                    position: 'absolute',
                    left: `${b.x * 100}%`,
                    top: `${b.y * 100}%`,
                    width: `${b.w * 100}%`,
                    height: `${b.h * 100}%`,
                    background: 'rgba(9, 9, 11, 0.92)',
                    border: '1.5px solid #ef4444',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    color: '#fff',
                    fontSize: 11,
                  }}
                >
                  #{i + 1}
                </div>
              ))}

              {draftBox && (
                <div
                  style={{
                    position: 'absolute',
                    left: `${draftBox.x * 100}%`,
                    top: `${draftBox.y * 100}%`,
                    width: `${draftBox.w * 100}%`,
                    height: `${draftBox.h * 100}%`,
                    background: 'rgba(9, 9, 11, 0.65)',
                    border: '1.5px dashed #ef4444',
                    pointerEvents: 'none',
                  }}
                />
              )}
            </div>

            <span className="field-helper">
              Haz clic y arrastra sobre cualquier dato sensible para dibujar una barra de censura
              permanente.
            </span>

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
                  Página {currentPageNum} / {pages.length}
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
          <h2 className="sidebar-title">Censura permanente</h2>

          <div className="info-box">
            <strong>Eliminación real de datos:</strong> las páginas censuradas se rasterizan con
            bloques negros opacos para destruir el texto subyacente (nadie podrá copiarlo ni
            recuperarlo).
          </div>

          <div className="field-group">
            <span className="field-label">
              Zonas en página {currentPageNum} ({currentBoxes.length})
            </span>
            {currentBoxes.length === 0 ? (
              <span className="field-helper">
                Arrastra sobre la página para tapar nombres, DNI, cuentas o precios.
              </span>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                {currentBoxes.map((b, i) => (
                  <div
                    key={b.id}
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      padding: '6px 10px',
                      borderRadius: 8,
                      background: 'var(--bg-page)',
                      border: '1px solid var(--border-subtle)',
                      fontSize: 13,
                    }}
                  >
                    <span>Zona censurada #{i + 1}</span>
                    <button
                      type="button"
                      className="icon-btn danger"
                      onClick={() =>
                        setBoxesByPage((prev) => ({
                          ...prev,
                          [currentPageNum]: (prev[currentPageNum] || []).filter((x) => x.id !== b.id),
                        }))
                      }
                    >
                      <Trash2 size={13} />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>

        <div className="sidebar-footer">
          <button
            id="run-redact-btn"
            type="button"
            className="btn btn-primary btn-lg btn-full"
            disabled={processing || totalBoxes === 0}
            onClick={handleApply}
          >
            {processing ? (
              <>
                <Loader2 size={18} className="spin" />
                Aplicando censura...
              </>
            ) : (
              <>
                <EyeOff size={18} />
                Censurar PDF ({totalBoxes})
              </>
            )}
          </button>
        </div>
      </aside>
    </div>
  );
}
