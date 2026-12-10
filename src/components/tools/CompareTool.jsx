import { useMemo, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight, Columns2, Loader2, Sparkles, Upload } from 'lucide-react';
import {
  createSamplePdf,
  extractPdfText,
  renderPdfPages,
} from '../../utils/pdfEngine';

export default function CompareTool({ notify }) {
  const [docA, setDocA] = useState(null);
  const [docB, setDocB] = useState(null);
  const [loading, setLoading] = useState(false);
  const [pageIdx, setPageIdx] = useState(0);
  const inputARef = useRef(null);
  const inputBRef = useRef(null);

  const inspectDoc = async (file) => {
    const [pages, texts] = await Promise.all([
      renderPdfPages(file, { targetWidth: 460 }),
      extractPdfText(file),
    ]);
    return { name: file.name, pages, texts };
  };

  const handleLoadFile = async (slot, file) => {
    if (!file) return;
    setLoading(true);
    try {
      const parsed = await inspectDoc(file);
      if (slot === 'A') setDocA(parsed);
      else setDocB(parsed);
      setPageIdx(0);
    } catch (err) {
      notify(`No se pudo cargar el PDF: ${err.message}`, 'error');
    } finally {
      setLoading(false);
    }
  };

  const handleLoadSamples = async () => {
    setLoading(true);
    try {
      const [f1, f2] = await Promise.all([createSamplePdf(0), createSamplePdf(1)]);
      const [p1, p2] = await Promise.all([inspectDoc(f1), inspectDoc(f2)]);
      setDocA(p1);
      setDocB(p2);
      setPageIdx(0);
    } finally {
      setLoading(false);
    }
  };

  const maxPages = Math.max(docA?.pages.length || 0, docB?.pages.length || 0);

  const pageDiff = useMemo(() => {
    const textA = (docA?.texts[pageIdx]?.text || '').split('\n').filter(Boolean);
    const textB = (docB?.texts[pageIdx]?.text || '').split('\n').filter(Boolean);
    const setA = new Set(textA);
    const setB = new Set(textB);
    const removed = textA.filter((line) => !setB.has(line));
    const added = textB.filter((line) => !setA.has(line));
    return { removed, added };
  }, [docA, docB, pageIdx]);

  if (!docA && !docB && !loading) {
    return (
      <div className="dropzone-stage">
        <div className="dropzone-card">
          <div className="dropzone-icon" style={{ background: 'var(--cat-visual-bg)', color: 'var(--cat-visual)' }}>
            <Columns2 size={30} />
          </div>
          <h2>Compara 2 versiones de un PDF</h2>
          <p className="dropzone-subtitle">
            Visualiza ambos documentos lado a lado y detecta líneas añadidas o modificadas al instante.
          </p>

          <input
            ref={inputARef}
            type="file"
            accept=".pdf,application/pdf"
            style={{ display: 'none' }}
            onChange={(e) => handleLoadFile('A', e.target.files?.[0])}
          />
          <input
            ref={inputBRef}
            type="file"
            accept=".pdf,application/pdf"
            style={{ display: 'none' }}
            onChange={(e) => handleLoadFile('B', e.target.files?.[0])}
          />

          <div style={{ display: 'flex', justifyContent: 'center', gap: 12, flexWrap: 'wrap' }}>
            <button type="button" className="btn btn-primary" onClick={() => inputARef.current?.click()}>
              <Upload size={16} />
              Subir PDF Original (A)
            </button>
            <button type="button" className="btn btn-secondary" onClick={() => inputBRef.current?.click()}>
              <Upload size={16} />
              Subir PDF Comparado (B)
            </button>
          </div>

          <div className="sample-divider">
            <span>¿Quieres probar la comparación ahora?</span>
            <button
              id="load-sample-btn"
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={handleLoadSamples}
            >
              <Sparkles size={14} />
              Cargar 2 PDFs de ejemplo
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="workspace-layout">
      <div className="workspace-canvas">
        <div className="canvas-toolbar">
          <div className="canvas-meta">
            <span className="mono-chip">A: {docA?.name || 'Sin cargar'}</span>
            <span className="mono-chip">B: {docB?.name || 'Sin cargar'}</span>
          </div>
          <div className="canvas-toolbar-btns">
            <input
              ref={inputARef}
              type="file"
              accept=".pdf,application/pdf"
              style={{ display: 'none' }}
              onChange={(e) => handleLoadFile('A', e.target.files?.[0])}
            />
            <input
              ref={inputBRef}
              type="file"
              accept=".pdf,application/pdf"
              style={{ display: 'none' }}
              onChange={(e) => handleLoadFile('B', e.target.files?.[0])}
            />
            <button type="button" className="btn btn-secondary btn-sm" onClick={() => inputARef.current?.click()}>
              Cambiar A
            </button>
            <button type="button" className="btn btn-secondary btn-sm" onClick={() => inputBRef.current?.click()}>
              Cambiar B
            </button>
          </div>
        </div>

        {loading ? (
          <div className="loading-box">
            <Loader2 size={28} className="spin" />
            <span>Comparando documentos...</span>
          </div>
        ) : (
          <>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))', gap: 18 }}>
              <div className="text-page-card">
                <div className="text-page-header">
                  <span>Documento A · Pág. {pageIdx + 1}</span>
                </div>
                <div style={{ padding: 14, display: 'flex', justifyContent: 'center', background: 'var(--bg-subtle)' }}>
                  {docA?.pages[pageIdx] ? (
                    <img
                      src={docA.pages[pageIdx].thumbnail}
                      alt="Documento A"
                      style={{ maxWidth: '100%', borderRadius: 4, boxShadow: 'var(--shadow-paper)' }}
                    />
                  ) : (
                    <span className="field-helper" style={{ padding: 40 }}>
                      (Sin página {pageIdx + 1} en A)
                    </span>
                  )}
                </div>
              </div>

              <div className="text-page-card">
                <div className="text-page-header">
                  <span>Documento B · Pág. {pageIdx + 1}</span>
                </div>
                <div style={{ padding: 14, display: 'flex', justifyContent: 'center', background: 'var(--bg-subtle)' }}>
                  {docB?.pages[pageIdx] ? (
                    <img
                      src={docB.pages[pageIdx].thumbnail}
                      alt="Documento B"
                      style={{ maxWidth: '100%', borderRadius: 4, boxShadow: 'var(--shadow-paper)' }}
                    />
                  ) : (
                    <span className="field-helper" style={{ padding: 40 }}>
                      (Sin página {pageIdx + 1} en B)
                    </span>
                  )}
                </div>
              </div>
            </div>

            {maxPages > 1 && (
              <div style={{ display: 'flex', justifyContent: 'center', alignItems: 'center', gap: 10 }}>
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  disabled={pageIdx === 0}
                  onClick={() => setPageIdx((i) => Math.max(0, i - 1))}
                >
                  <ChevronLeft size={15} />
                  Anterior
                </button>
                <span className="mono-chip">
                  Página {pageIdx + 1} / {maxPages}
                </span>
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  disabled={pageIdx >= maxPages - 1}
                  onClick={() => setPageIdx((i) => Math.min(maxPages - 1, i + 1))}
                >
                  Siguiente
                  <ChevronRight size={15} />
                </button>
              </div>
            )}
          </>
        )}
      </div>

      <aside className="workspace-sidebar">
        <div className="sidebar-body">
          <h2 className="sidebar-title">Diferencias (Pág. {pageIdx + 1})</h2>

          {pageDiff.removed.length === 0 && pageDiff.added.length === 0 ? (
            <div className="info-box">
              No se detectaron diferencias textuales entre la página {pageIdx + 1} de A y B.
            </div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 10, maxHeight: 460, overflowY: 'auto' }}>
              {pageDiff.removed.length > 0 && (
                <div className="info-box" style={{ background: 'var(--danger-bg)', color: 'var(--danger)' }}>
                  <strong>Solo en A ({pageDiff.removed.length}):</strong>
                  <ul style={{ margin: '6px 0 0', paddingLeft: 16, fontSize: 12 }}>
                    {pageDiff.removed.slice(0, 8).map((line, i) => (
                      <li key={i}>− {line}</li>
                    ))}
                  </ul>
                </div>
              )}

              {pageDiff.added.length > 0 && (
                <div className="info-box" style={{ background: 'var(--success-bg)', color: 'var(--success)' }}>
                  <strong>Solo en B ({pageDiff.added.length}):</strong>
                  <ul style={{ margin: '6px 0 0', paddingLeft: 16, fontSize: 12 }}>
                    {pageDiff.added.slice(0, 8).map((line, i) => (
                      <li key={i}>+ {line}</li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          )}
        </div>
      </aside>
    </div>
  );
}
