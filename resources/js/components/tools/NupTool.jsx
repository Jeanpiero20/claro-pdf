import { useEffect, useState } from 'react';
import { Grid2x2, Loader2 } from 'lucide-react';
import Dropzone from '../Dropzone';
import ResultView from '../ResultView';
import {
  createSamplePdf,
  formatBytes,
  inspectPdfSummary,
  nupPdf,
  triggerDownload,
} from '../../utils/pdfEngine';

export default function NupTool({
  tool,
  initialFile,
  onConsumeInitial,
  onChainToTool,
  notify,
}) {
  const [file, setFile] = useState(null);
  const [summary, setSummary] = useState(null);
  const [loading, setLoading] = useState(false);

  const [pagesPerSheet, setPagesPerSheet] = useState(2); // 2 | 4
  const [pageSize, setPageSize] = useState('a4'); // 'a4' | 'letter'
  const [drawBorder, setDrawBorder] = useState(true);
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
      const res = await nupPdf(file, { pagesPerSheet, pageSize, drawBorder });
      setResult(res);
      triggerDownload(res.blob, res.filename);
    } catch (err) {
      notify(err.message || 'Error al agrupar páginas por hoja.', 'error');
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
        sampleLabel="Cargar PDF de ejemplo (4 págs.)"
        loadingSample={loading}
      />
    );
  }

  const outSheets = summary ? Math.ceil(summary.pageCount / pagesPerSheet) : 0;

  return (
    <div className="workspace-layout">
      <div className="workspace-canvas">
        <div className="canvas-toolbar">
          <div className="canvas-meta">
            <strong>{file?.name}</strong>
            {summary && <span className="mono-chip">{summary.pageCount} págs. → {outSheets} {outSheets === 1 ? 'hoja' : 'hojas'}</span>}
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
            <span>Preparando esquema de hojas...</span>
          </div>
        ) : (
          <div className="wm-preview-stage" style={{ paddingTop: 20 }}>
            <div
              style={{
                background: '#ffffff',
                borderRadius: 10,
                padding: 18,
                boxShadow: 'var(--shadow-md)',
                maxWidth: pagesPerSheet === 2 ? 520 : 400,
                width: '100%',
                display: 'grid',
                gridTemplateColumns: '1fr 1fr',
                gap: 12,
              }}
            >
              {Array.from({ length: pagesPerSheet }).map((_, i) => (
                <div
                  key={i}
                  style={{
                    border: drawBorder ? '1.5px solid #d4d1c8' : '1px dashed #e4e2dc',
                    borderRadius: 4,
                    overflow: 'hidden',
                    background: '#faf9f7',
                    position: 'relative',
                  }}
                >
                  <img src={summary.thumbnail} alt={`Slot ${i + 1}`} style={{ width: '100%', display: 'block', opacity: i < summary.pageCount ? 1 : 0.2 }} />
                  <span className="thumb-badge-index">Pág. {i + 1}</span>
                </div>
              ))}
            </div>
            <span className="field-helper">
              Vista esquemática de cada hoja resultante ({pagesPerSheet} páginas por hoja).
            </span>
          </div>
        )}
      </div>

      <aside className="workspace-sidebar">
        <div className="sidebar-body">
          <h2 className="sidebar-title">Varias páginas por hoja</h2>

          <div className="field-group">
            <span className="field-label">Distribución (N-up)</span>
            <div className="segmented">
              <button type="button" className={`segmented-btn ${pagesPerSheet === 2 ? 'active' : ''}`} onClick={() => setPagesPerSheet(2)}>
                2 por hoja (Apaisado)
              </button>
              <button type="button" className={`segmented-btn ${pagesPerSheet === 4 ? 'active' : ''}`} onClick={() => setPagesPerSheet(4)}>
                4 por hoja (2×2)
              </button>
            </div>
          </div>

          <div className="field-group">
            <span className="field-label">Tamaño de hoja</span>
            <div className="segmented">
              <button type="button" className={`segmented-btn ${pageSize === 'a4' ? 'active' : ''}`} onClick={() => setPageSize('a4')}>
                A4
              </button>
              <button type="button" className={`segmented-btn ${pageSize === 'letter' ? 'active' : ''}`} onClick={() => setPageSize('letter')}>
                Carta
              </button>
            </div>
          </div>

          <label className="checkbox-row">
            <input type="checkbox" checked={drawBorder} onChange={(e) => setDrawBorder(e.target.checked)} />
            <span>Dibujar borde delgado alrededor de cada página</span>
          </label>
        </div>

        <div className="sidebar-footer">
          <button id="run-nup-btn" type="button" className="btn btn-primary btn-lg btn-full" disabled={processing} onClick={handleApply}>
            {processing ? (
              <><Loader2 size={18} className="spin" /> Agrupando páginas...</>
            ) : (
              <><Grid2x2 size={18} /> Crear PDF ({pagesPerSheet} en 1)</>
            )}
          </button>
        </div>
      </aside>
    </div>
  );
}
