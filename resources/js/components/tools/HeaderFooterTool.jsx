import { useEffect, useState } from 'react';
import { ChevronLeft, ChevronRight, Loader2, PanelTop } from 'lucide-react';
import Dropzone from '../Dropzone';
import ResultView from '../ResultView';
import {
  createSamplePdf,
  formatBytes,
  headerFooterPdf,
  renderPdfPages,
  triggerDownload,
} from '../../utils/pdfEngine';

export default function HeaderFooterTool({
  tool,
  initialFile,
  onConsumeInitial,
  onChainToTool,
  notify,
}) {
  const [file, setFile] = useState(null);
  const [pages, setPages] = useState([]);
  const [pageIdx, setPageIdx] = useState(0);
  const [loading, setLoading] = useState(false);

  const [headerLeft, setHeaderLeft] = useState('Confidencial Interno');
  const [headerCenter, setHeaderCenter] = useState('');
  const [headerRight, setHeaderRight] = useState('{fecha}');
  const [footerLeft, setFooterLeft] = useState('Documento Oficial');
  const [footerCenter, setFooterCenter] = useState('');
  const [footerRight, setFooterRight] = useState('Pág. {pagina} de {total}');
  const [fontSize, setFontSize] = useState(10);
  const [skipFirstPage, setSkipFirstPage] = useState(false);

  const [processing, setProcessing] = useState(false);
  const [result, setResult] = useState(null);

  const loadFile = async (pdfFile) => {
    if (!pdfFile) return;
    setLoading(true);
    setFile(pdfFile);
    try {
      const rendered = await renderPdfPages(pdfFile, { targetWidth: 500 });
      setPages(rendered);
      setPageIdx(0);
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
      const res = await headerFooterPdf(file, {
        headerLeft,
        headerCenter,
        headerRight,
        footerLeft,
        footerCenter,
        footerRight,
        fontSize,
        skipFirstPage,
      });
      setResult(res);
      triggerDownload(res.blob, res.filename);
    } catch (err) {
      notify(err.message || 'Error al aplicar encabezado y pie.', 'error');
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

  const currentPage = pages[pageIdx];
  const today = new Date().toLocaleDateString('es-ES');
  const fmt = (raw) =>
    (raw || '')
      .replace(/\{pagina\}/gi, String(pageIdx + 1))
      .replace(/\{total\}/gi, String(pages.length))
      .replace(/\{fecha\}/gi, today);
  const showOverlay = !(skipFirstPage && pageIdx === 0);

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

        {loading || !currentPage ? (
          <div className="loading-box">
            <Loader2 size={28} className="spin" />
            <span>Preparando vista previa...</span>
          </div>
        ) : (
          <div className="wm-preview-stage">
            <div className="wm-page-frame" id="hf-live-preview">
              <img src={currentPage.thumbnail} alt={`Página ${pageIdx + 1}`} />
              {showOverlay && (
                <>
                  {headerLeft && (
                    <span className="num-live-badge" style={{ top: '2.5%', left: '5%', fontSize: `${fontSize}px` }}>
                      {fmt(headerLeft)}
                    </span>
                  )}
                  {headerCenter && (
                    <span className="num-live-badge" style={{ top: '2.5%', left: '50%', transform: 'translateX(-50%)', fontSize: `${fontSize}px` }}>
                      {fmt(headerCenter)}
                    </span>
                  )}
                  {headerRight && (
                    <span className="num-live-badge" style={{ top: '2.5%', right: '5%', fontSize: `${fontSize}px` }}>
                      {fmt(headerRight)}
                    </span>
                  )}
                  {footerLeft && (
                    <span className="num-live-badge" style={{ bottom: '2.5%', left: '5%', fontSize: `${fontSize}px` }}>
                      {fmt(footerLeft)}
                    </span>
                  )}
                  {footerCenter && (
                    <span className="num-live-badge" style={{ bottom: '2.5%', left: '50%', transform: 'translateX(-50%)', fontSize: `${fontSize}px` }}>
                      {fmt(footerCenter)}
                    </span>
                  )}
                  {footerRight && (
                    <span className="num-live-badge" style={{ bottom: '2.5%', right: '5%', fontSize: `${fontSize}px` }}>
                      {fmt(footerRight)}
                    </span>
                  )}
                </>
              )}
            </div>

            {pages.length > 1 && (
              <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  disabled={pageIdx === 0}
                  onClick={() => setPageIdx((i) => Math.max(0, i - 1))}
                >
                  <ChevronLeft size={15} /> Anterior
                </button>
                <span className="mono-chip">
                  Página {pageIdx + 1} / {pages.length}
                </span>
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  disabled={pageIdx === pages.length - 1}
                  onClick={() => setPageIdx((i) => Math.min(pages.length - 1, i + 1))}
                >
                  Siguiente <ChevronRight size={15} />
                </button>
              </div>
            )}
          </div>
        )}
      </div>

      <aside className="workspace-sidebar">
        <div className="sidebar-body">
          <h2 className="sidebar-title">Encabezado y Pie (Nitro)</h2>
          <span className="field-helper">
            Variables disponibles: <code>{'{pagina}'}</code>, <code>{'{total}'}</code>, <code>{'{fecha}'}</code>
          </span>

          <div className="field-group">
            <span className="field-label">Encabezado (Izq / Centro / Der)</span>
            <input className="text-input" placeholder="Izquierda" value={headerLeft} onChange={(e) => setHeaderLeft(e.target.value)} />
            <input className="text-input" placeholder="Centro" value={headerCenter} onChange={(e) => setHeaderCenter(e.target.value)} />
            <input className="text-input" placeholder="Derecha" value={headerRight} onChange={(e) => setHeaderRight(e.target.value)} />
          </div>

          <div className="field-group">
            <span className="field-label">Pie de página (Izq / Centro / Der)</span>
            <input className="text-input" placeholder="Izquierda" value={footerLeft} onChange={(e) => setFooterLeft(e.target.value)} />
            <input className="text-input" placeholder="Centro" value={footerCenter} onChange={(e) => setFooterCenter(e.target.value)} />
            <input className="text-input" placeholder="Derecha" value={footerRight} onChange={(e) => setFooterRight(e.target.value)} />
          </div>

          <div className="field-group">
            <label className="field-label">
              <span>Tamaño de fuente</span>
              <span className="mono-chip">{fontSize} pt</span>
            </label>
            <input type="range" className="range-input" min={8} max={16} value={fontSize} onChange={(e) => setFontSize(parseInt(e.target.value, 10))} />
          </div>

          <label className="checkbox-row">
            <input type="checkbox" checked={skipFirstPage} onChange={(e) => setSkipFirstPage(e.target.checked)} />
            <span>Omitir primera página (portada)</span>
          </label>
        </div>

        <div className="sidebar-footer">
          <button
            id="run-hf-btn"
            type="button"
            className="btn btn-primary btn-lg btn-full"
            disabled={processing}
            onClick={handleApply}
          >
            {processing ? (
              <>
                <Loader2 size={18} className="spin" /> Aplicando...
              </>
            ) : (
              <>
                <PanelTop size={18} /> Aplicar Encabezado y Pie
              </>
            )}
          </button>
        </div>
      </aside>
    </div>
  );
}
