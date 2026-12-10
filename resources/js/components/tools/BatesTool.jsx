import { useEffect, useState } from 'react';
import { ChevronLeft, ChevronRight, ListOrdered, Loader2 } from 'lucide-react';
import Dropzone from '../Dropzone';
import ResultView from '../ResultView';
import {
  batesNumberPdf,
  createSamplePdf,
  formatBytes,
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

export default function BatesTool({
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

  const [prefix, setPrefix] = useState('EXP-2026-');
  const [suffix, setSuffix] = useState('');
  const [digits, setDigits] = useState(5);
  const [startNumber, setStartNumber] = useState(1);
  const [position, setPosition] = useState('bottom-right');
  const [fontSize, setFontSize] = useState(11);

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
      const res = await batesNumberPdf(file, {
        prefix,
        suffix,
        digits,
        startNumber,
        position,
        fontSize,
      });
      setResult(res);
      triggerDownload(res.blob, res.filename);
    } catch (err) {
      notify(err.message || 'Error al aplicar numeración Bates.', 'error');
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
  const sampleCode = `${prefix}${String(startNumber + pageIdx).padStart(Math.max(1, digits), '0')}${suffix}`;
  const badgeStyle = {
    fontFamily: 'var(--font-mono)',
    fontWeight: 700,
    fontSize: `${fontSize}px`,
    top: position.startsWith('top') ? '3%' : 'auto',
    bottom: position.startsWith('bottom') ? '3%' : 'auto',
    left: position.endsWith('left') ? '5%' : position.endsWith('center') ? '50%' : 'auto',
    right: position.endsWith('right') ? '5%' : 'auto',
    transform: position.endsWith('center') ? 'translateX(-50%)' : 'none',
  };

  return (
    <div className="workspace-layout">
      <div className="workspace-canvas">
        <div className="canvas-toolbar">
          <div className="canvas-meta">
            <strong>{file?.name}</strong>
            <span className="mono-chip">{sampleCode}</span>
            {file && <span className="mono-chip">{formatBytes(file.size)}</span>}
          </div>
          <div className="canvas-toolbar-btns">
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => { setFile(null); setPages([]); }}>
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
            <div className="wm-page-frame" id="bates-live-preview">
              <img src={currentPage.thumbnail} alt={`Página ${pageIdx + 1}`} />
              <span className="num-live-badge" style={badgeStyle}>
                {sampleCode}
              </span>
            </div>

            {pages.length > 1 && (
              <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                <button type="button" className="btn btn-secondary btn-sm" disabled={pageIdx === 0} onClick={() => setPageIdx((i) => i - 1)}>
                  <ChevronLeft size={15} /> Anterior
                </button>
                <span className="mono-chip">Página {pageIdx + 1} / {pages.length}</span>
                <button type="button" className="btn btn-secondary btn-sm" disabled={pageIdx === pages.length - 1} onClick={() => setPageIdx((i) => i + 1)}>
                  Siguiente <ChevronRight size={15} />
                </button>
              </div>
            )}
          </div>
        )}
      </div>

      <aside className="workspace-sidebar">
        <div className="sidebar-body">
          <h2 className="sidebar-title">Numeración Bates (Legal)</h2>

          <div className="field-group">
            <label className="field-label" htmlFor="bates-prefix-input">Prefijo</label>
            <input id="bates-prefix-input" className="text-input" value={prefix} onChange={(e) => setPrefix(e.target.value)} />
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
            <div className="field-group">
              <label className="field-label">Inicio</label>
              <input type="number" min={1} className="text-input" value={startNumber} onChange={(e) => setStartNumber(Math.max(1, parseInt(e.target.value, 10) || 1))} />
            </div>
            <div className="field-group">
              <label className="field-label">Dígitos</label>
              <input type="number" min={1} max={10} className="text-input" value={digits} onChange={(e) => setDigits(Math.min(10, Math.max(1, parseInt(e.target.value, 10) || 5)))} />
            </div>
          </div>

          <div className="field-group">
            <label className="field-label">Sufijo (opcional)</label>
            <input className="text-input" placeholder="Ej: -A" value={suffix} onChange={(e) => setSuffix(e.target.value)} />
          </div>

          <div className="field-group">
            <span className="field-label">Posición del folio</span>
            <div className="pos-grid">
              {POSITIONS.map((p) => (
                <button key={p.id} type="button" className={`pos-cell ${position === p.id ? 'active' : ''}`} onClick={() => setPosition(p.id)}>
                  {p.label}
                </button>
              ))}
            </div>
          </div>

          <div className="info-box">
            Vista de secuencia: <strong>{`${prefix}${String(startNumber).padStart(digits, '0')}${suffix}`}</strong> →{' '}
            <strong>{`${prefix}${String(startNumber + Math.max(0, pages.length - 1)).padStart(digits, '0')}${suffix}`}</strong>
          </div>
        </div>

        <div className="sidebar-footer">
          <button id="run-bates-btn" type="button" className="btn btn-primary btn-lg btn-full" disabled={processing} onClick={handleApply}>
            {processing ? (
              <><Loader2 size={18} className="spin" /> Estampando folios...</>
            ) : (
              <><ListOrdered size={18} /> Aplicar Numeración Bates</>
            )}
          </button>
        </div>
      </aside>
    </div>
  );
}
