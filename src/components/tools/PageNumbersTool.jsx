import { useEffect, useState } from 'react';
import { ChevronLeft, ChevronRight, Hash, Loader2 } from 'lucide-react';
import Dropzone from '../Dropzone';
import ResultView from '../ResultView';
import {
  createSamplePdf,
  formatBytes,
  numberPagesPdf,
  renderPdfPages,
  triggerDownload,
} from '../../utils/pdfEngine';

const POSITIONS = [
  { id: 'top-left', label: 'Sup. Izq.' },
  { id: 'top-center', label: 'Sup. Centro' },
  { id: 'top-right', label: 'Sup. Der.' },
  { id: 'bottom-left', label: 'Inf. Izq.' },
  { id: 'bottom-center', label: 'Inf. Centro' },
  { id: 'bottom-right', label: 'Inf. Der.' },
];

export default function PageNumbersTool({
  tool,
  initialFile,
  onConsumeInitial,
  onChainToTool,
  notify,
}) {
  const [file, setFile] = useState(null);
  const [pages, setPages] = useState([]);
  const [previewIndex, setPreviewIndex] = useState(0);
  const [loadingPages, setLoadingPages] = useState(false);

  const [position, setPosition] = useState('bottom-center');
  const [format, setFormat] = useState('page-of'); // 'simple' | 'slash' | 'page-of'
  const [startNumber, setStartNumber] = useState(1);
  const [skipFirstPage, setSkipFirstPage] = useState(false);
  const [fontSize, setFontSize] = useState(11);

  const [processing, setProcessing] = useState(false);
  const [result, setResult] = useState(null);

  const loadFile = async (pdfFile) => {
    if (!pdfFile) return;
    setLoadingPages(true);
    setFile(pdfFile);
    try {
      const rendered = await renderPdfPages(pdfFile, { targetWidth: 500 });
      setPages(rendered);
      setPreviewIndex(0);
    } catch (err) {
      notify(`No se pudo abrir el PDF: ${err.message}`, 'error');
      setFile(null);
    } finally {
      setLoadingPages(false);
    }
  };

  useEffect(() => {
    if (initialFile) {
      loadFile(initialFile);
      onConsumeInitial();
    }
  }, [initialFile]);

  const handleLoadSample = async () => {
    setLoadingPages(true);
    try {
      const sample = await createSamplePdf(0);
      await loadFile(sample);
    } finally {
      setLoadingPages(false);
    }
  };

  const handleApply = async () => {
    setProcessing(true);
    try {
      const res = await numberPagesPdf(file, {
        position,
        format,
        startNumber,
        skipFirstPage,
        fontSize,
      });
      setResult(res);
      triggerDownload(res.blob, res.filename);
    } catch (err) {
      notify(`Error al numerar páginas: ${err.message}`, 'error');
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

  if (!file && !loadingPages) {
    return (
      <Dropzone
        tool={tool}
        onFilesSelected={(files) => loadFile(files[0])}
        onLoadSample={handleLoadSample}
        sampleLabel="Cargar PDF de ejemplo"
        loadingSample={loadingPages}
      />
    );
  }

  const currentPage = pages[previewIndex];
  const isSkipped = skipFirstPage && previewIndex === 0;
  const totalCount = skipFirstPage ? Math.max(1, pages.length - 1) : pages.length;
  const currentNum = startNumber + (skipFirstPage ? previewIndex - 1 : previewIndex);
  const totalNum = startNumber + totalCount - 1;

  let previewLabel = `${currentNum}`;
  if (format === 'slash') previewLabel = `${currentNum} / ${totalNum}`;
  if (format === 'page-of') previewLabel = `Página ${currentNum} de ${totalNum}`;

  const badgeStyle = {
    fontSize: `${Math.max(10, Math.round(fontSize * 0.95))}px`,
    top: position.startsWith('top') ? '3%' : 'auto',
    bottom: position.startsWith('bottom') ? '3%' : 'auto',
    left: position.endsWith('left') ? '6%' : position.endsWith('center') ? '50%' : 'auto',
    right: position.endsWith('right') ? '6%' : 'auto',
    transform: position.endsWith('center') ? 'translateX(-50%)' : 'none',
  };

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

        {loadingPages || !currentPage ? (
          <div className="loading-box">
            <Loader2 size={28} className="spin" />
            <span>Preparando vista previa...</span>
          </div>
        ) : (
          <div className="wm-preview-stage">
            <div className="wm-page-frame" id="numbers-live-preview">
              <img src={currentPage.thumbnail} alt={`Página ${previewIndex + 1}`} />
              {!isSkipped && (
                <span className="num-live-badge" style={badgeStyle}>
                  {previewLabel}
                </span>
              )}
            </div>

            {pages.length > 1 && (
              <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  disabled={previewIndex === 0}
                  onClick={() => setPreviewIndex((i) => Math.max(0, i - 1))}
                >
                  <ChevronLeft size={15} />
                  Anterior
                </button>
                <span className="mono-chip">
                  Página {previewIndex + 1} / {pages.length}
                </span>
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  disabled={previewIndex === pages.length - 1}
                  onClick={() => setPreviewIndex((i) => Math.min(pages.length - 1, i + 1))}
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
          <h2 className="sidebar-title">Numerar páginas</h2>

          <div className="field-group">
            <span className="field-label">Posición</span>
            <div className="pos-grid">
              {POSITIONS.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  className={`pos-cell ${position === p.id ? 'active' : ''}`}
                  onClick={() => setPosition(p.id)}
                >
                  {p.label}
                </button>
              ))}
            </div>
          </div>

          <div className="field-group">
            <span className="field-label">Formato</span>
            <div className="segmented">
              <button
                type="button"
                className={`segmented-btn ${format === 'simple' ? 'active' : ''}`}
                onClick={() => setFormat('simple')}
              >
                1
              </button>
              <button
                type="button"
                className={`segmented-btn ${format === 'slash' ? 'active' : ''}`}
                onClick={() => setFormat('slash')}
              >
                1 / N
              </button>
              <button
                type="button"
                className={`segmented-btn ${format === 'page-of' ? 'active' : ''}`}
                onClick={() => setFormat('page-of')}
              >
                Pág. 1 de N
              </button>
            </div>
          </div>

          <div className="field-group">
            <label className="field-label" htmlFor="num-start-input">
              Empezar numeración en
            </label>
            <input
              id="num-start-input"
              type="number"
              min={1}
              className="text-input"
              value={startNumber}
              onChange={(e) => setStartNumber(Math.max(1, parseInt(e.target.value, 10) || 1))}
            />
          </div>

          <div className="field-group">
            <label className="field-label" htmlFor="num-size-range">
              <span>Tamaño de fuente</span>
              <span className="mono-chip">{fontSize} pt</span>
            </label>
            <input
              id="num-size-range"
              type="range"
              className="range-input"
              min={9}
              max={18}
              step={1}
              value={fontSize}
              onChange={(e) => setFontSize(parseInt(e.target.value, 10))}
            />
          </div>

          <label className="checkbox-row">
            <input
              type="checkbox"
              checked={skipFirstPage}
              onChange={(e) => setSkipFirstPage(e.target.checked)}
            />
            <span>Omitir primera página (portada)</span>
          </label>
        </div>

        <div className="sidebar-footer">
          <button
            id="run-numbers-btn"
            type="button"
            className="btn btn-primary btn-lg btn-full"
            disabled={processing}
            onClick={handleApply}
          >
            {processing ? (
              <>
                <Loader2 size={18} className="spin" />
                Numerando páginas...
              </>
            ) : (
              <>
                <Hash size={18} />
                Aplicar numeración
              </>
            )}
          </button>
        </div>
      </aside>
    </div>
  );
}
