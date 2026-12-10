import { useState } from 'react';
import { FilePlus, Loader2 } from 'lucide-react';
import ResultView from '../ResultView';
import { createPdfFromScratch, triggerDownload } from '../../utils/pdfEngine';

const DEFAULT_BODY = `Este documento fue redactado y generado directamente desde ClaroPDF sin necesidad de abrir Word ni instalar programas externos.

1. Ideal para redactar comunicados, actas rápidas o notas listas para firmar.
2. También puedes generar cuadernos de hojas en blanco, rayadas o cuadriculadas para imprimir o usar en tablet.
3. 100% libre, privado y sin marcas de agua.`;

export default function CreatePdfTool({ tool, onChainToTool, notify }) {
  const [mode, setMode] = useState('document'); // 'document' | 'blank' | 'lined' | 'grid'
  const [title, setTitle] = useState('Acta de Reunión — Proyecto 2026');
  const [body, setBody] = useState(DEFAULT_BODY);
  const [pageCount, setPageCount] = useState(5);
  const [pageSize, setPageSize] = useState('a4');
  const [processing, setProcessing] = useState(false);
  const [result, setResult] = useState(null);

  const handleCreate = async () => {
    setProcessing(true);
    try {
      const res = await createPdfFromScratch({ mode, title, body, pageCount, pageSize });
      setResult(res);
      triggerDownload(res.blob, res.filename);
    } catch (err) {
      notify(err.message || 'Error al crear el PDF.', 'error');
    } finally {
      setProcessing(false);
    }
  };

  if (result) {
    return (
      <ResultView
        result={result}
        currentToolId={tool.id}
        onReset={() => setResult(null)}
        onChainToTool={onChainToTool}
      />
    );
  }

  return (
    <div className="workspace-layout">
      <div className="workspace-canvas">
        <div className="canvas-toolbar">
          <div className="canvas-meta">
            <strong>Crear documento PDF desde cero</strong>
            <span className="mono-chip">{pageSize.toUpperCase()}</span>
          </div>
        </div>

        {mode === 'document' ? (
          <div className="text-page-card" style={{ maxWidth: 740, width: '100%', margin: '0 auto', padding: 24, display: 'flex', flexDirection: 'column', gap: 14 }}>
            <div className="field-group">
              <label className="field-label" htmlFor="create-pdf-title">Título del documento</label>
              <input
                id="create-pdf-title"
                type="text"
                className="text-input"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
              />
            </div>

            <div className="field-group">
              <label className="field-label" htmlFor="create-pdf-body">Contenido (texto con salto automático de páginas)</label>
              <textarea
                id="create-pdf-body"
                value={body}
                onChange={(e) => setBody(e.target.value)}
                style={{
                  width: '100%',
                  minHeight: 340,
                  padding: 14,
                  borderRadius: 10,
                  border: '1px solid var(--border-strong)',
                  background: 'var(--bg-surface)',
                  color: 'var(--ink-primary)',
                  fontFamily: 'var(--font-sans)',
                  fontSize: 14,
                  lineHeight: 1.65,
                  resize: 'vertical',
                }}
              />
            </div>
          </div>
        ) : (
          <div className="wm-preview-stage" style={{ paddingTop: 24 }}>
            <div
              style={{
                width: 320,
                height: 440,
                background: '#ffffff',
                borderRadius: 6,
                boxShadow: 'var(--shadow-md)',
                padding: 24,
                backgroundImage:
                  mode === 'lined'
                    ? 'repeating-linear-gradient(transparent, transparent 21px, #d4dce8 22px)'
                    : mode === 'grid'
                      ? 'linear-gradient(#e2e8f0 1px, transparent 1px), linear-gradient(90deg, #e2e8f0 1px, transparent 1px)'
                      : 'none',
                backgroundSize: mode === 'grid' ? '18px 18px' : 'auto',
                display: 'flex',
                alignItems: 'flex-end',
                justifyContent: 'center',
              }}
            >
              <span className="mono-chip">
                {pageCount} {pageCount === 1 ? 'hoja' : 'hojas'} · {pageSize.toUpperCase()}
              </span>
            </div>
          </div>
        )}
      </div>

      <aside className="workspace-sidebar">
        <div className="sidebar-body">
          <h2 className="sidebar-title">Crear PDF (Nitro)</h2>

          <div className="field-group">
            <span className="field-label">Tipo de documento</span>
            <div className="level-list">
              {[
                { id: 'document', label: 'Documento con texto', desc: 'Redacta título y párrafos con paginación automática.' },
                { id: 'lined', label: 'Hojas rayadas', desc: 'Cuaderno con líneas para imprimir o tomar notas.' },
                { id: 'grid', label: 'Hojas cuadriculadas', desc: 'Cuadrícula limpia para diagramas o matemáticas.' },
                { id: 'blank', label: 'Hojas en blanco', desc: 'PDF vacío listo para firmar, dibujar o anexar.' },
              ].map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  className={`level-card ${mode === opt.id ? 'active' : ''}`}
                  onClick={() => setMode(opt.id)}
                >
                  <strong>{opt.label}</strong>
                  <p>{opt.desc}</p>
                </button>
              ))}
            </div>
          </div>

          {mode !== 'document' && (
            <div className="field-group">
              <label className="field-label">Cantidad de hojas</label>
              <input
                type="number"
                min={1}
                max={50}
                className="text-input"
                value={pageCount}
                onChange={(e) => setPageCount(Math.min(50, Math.max(1, parseInt(e.target.value, 10) || 1)))}
              />
            </div>
          )}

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
        </div>

        <div className="sidebar-footer">
          <button id="run-create-pdf-btn" type="button" className="btn btn-primary btn-lg btn-full" disabled={processing} onClick={handleCreate}>
            {processing ? (
              <><Loader2 size={18} className="spin" /> Generando PDF...</>
            ) : (
              <><FilePlus size={18} /> Crear y descargar PDF</>
            )}
          </button>
        </div>
      </aside>
    </div>
  );
}
