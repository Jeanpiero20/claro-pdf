import { useEffect, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  ArrowUpDown,
  Copy,
  GripVertical,
  LayoutGrid,
  Loader2,
  Plus,
  RotateCcw,
  RotateCw,
  Trash2,
} from 'lucide-react';
import Dropzone from '../Dropzone';
import ResultView from '../ResultView';
import {
  createSamplePdf,
  formatBytes,
  organizeMultiPdf,
  renderPdfPages,
  triggerDownload,
} from '../../utils/pdfEngine';

export default function OrganizeTool({
  tool,
  initialFile,
  onConsumeInitial,
  onChainToTool,
  notify,
}) {
  const [sourceMap, setSourceMap] = useState({});
  const [primaryName, setPrimaryName] = useState('');
  const [originalPages, setOriginalPages] = useState([]);
  const [items, setItems] = useState([]);
  const [loadingPages, setLoadingPages] = useState(false);
  const [processing, setProcessing] = useState(false);
  const [result, setResult] = useState(null);
  const [dragIdx, setDragIdx] = useState(null);
  const [overIdx, setOverIdx] = useState(null);
  const addPdfRef = useRef(null);

  const appendPdfFile = async (pdfFile, { replace = false } = {}) => {
    if (!pdfFile) return;
    setLoadingPages(true);
    try {
      const rendered = await renderPdfPages(pdfFile);
      const sourceId = `src-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      const mapped = rendered.map((p) => ({
        uid: `${sourceId}-p${p.pageNumber}`,
        sourceId,
        sourceName: pdfFile.name,
        sourcePageIndex: p.pageNumber - 1,
        originalNumber: p.pageNumber,
        thumbnail: p.thumbnail,
        rotationDelta: 0,
      }));

      if (replace) {
        setSourceMap({ [sourceId]: pdfFile });
        setPrimaryName(pdfFile.name);
        setOriginalPages(mapped);
        setItems(mapped);
      } else {
        setSourceMap((prev) => ({ ...prev, [sourceId]: pdfFile }));
        setItems((prev) => [...prev, ...mapped]);
        notify(`Se añadieron ${mapped.length} páginas de ${pdfFile.name}.`);
      }
    } catch (err) {
      notify(`No se pudo abrir el PDF: ${err.message}`, 'error');
    } finally {
      setLoadingPages(false);
    }
  };

  useEffect(() => {
    if (initialFile) {
      appendPdfFile(initialFile, { replace: true });
      onConsumeInitial();
    }
  }, [initialFile]);

  const handleLoadSample = async () => {
    setLoadingPages(true);
    try {
      const sample = await createSamplePdf(0);
      await appendPdfFile(sample, { replace: true });
    } finally {
      setLoadingPages(false);
    }
  };

  const rotateItem = (uid, delta) => {
    setItems((prev) =>
      prev.map((it) =>
        it.uid === uid ? { ...it, rotationDelta: (it.rotationDelta + delta + 360) % 360 } : it
      )
    );
  };

  const rotateAll = (delta) => {
    setItems((prev) =>
      prev.map((it) => ({ ...it, rotationDelta: (it.rotationDelta + delta + 360) % 360 }))
    );
  };

  const reverseOrder = () => {
    setItems((prev) => [...prev].reverse());
  };

  const duplicateItem = (idx) => {
    setItems((prev) => {
      const target = prev[idx];
      const clone = {
        ...target,
        uid: `dup-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      };
      const copy = [...prev];
      copy.splice(idx + 1, 0, clone);
      return copy;
    });
  };

  const deleteItem = (uid) => {
    if (items.length <= 1) {
      notify('El documento debe conservar al menos 1 página.', 'error');
      return;
    }
    setItems((prev) => prev.filter((it) => it.uid !== uid));
  };

  const moveItem = (from, to) => {
    if (to < 0 || to >= items.length || from === to) return;
    setItems((prev) => {
      const copy = [...prev];
      const [moved] = copy.splice(from, 1);
      copy.splice(to, 0, moved);
      return copy;
    });
  };

  const handleSave = async () => {
    setProcessing(true);
    try {
      const res = await organizeMultiPdf(
        sourceMap,
        items.map((it) => ({
          sourceId: it.sourceId,
          sourcePageIndex: it.sourcePageIndex,
          rotationDelta: it.rotationDelta,
        })),
        primaryName || 'documento'
      );
      setResult(res);
      triggerDownload(res.blob, res.filename);
    } catch (err) {
      notify(err.message || 'Error al guardar los cambios.', 'error');
    } finally {
      setProcessing(false);
    }
  };

  const hasLoaded = Object.keys(sourceMap).length > 0;
  const totalBytes = Object.values(sourceMap).reduce((sum, f) => sum + (f?.size || 0), 0);

  if (result) {
    return (
      <ResultView
        result={result}
        currentToolId={tool.id}
        onReset={() => {
          setResult(null);
          setSourceMap({});
          setItems([]);
          setPrimaryName('');
        }}
        onChainToTool={onChainToTool}
      />
    );
  }

  if (!hasLoaded && !loadingPages) {
    return (
      <Dropzone
        tool={tool}
        onFilesSelected={(files) => appendPdfFile(files[0], { replace: true })}
        onLoadSample={handleLoadSample}
        sampleLabel="Cargar PDF de ejemplo (4 págs.)"
        loadingSample={loadingPages}
      />
    );
  }

  return (
    <div className="workspace-layout">
      <div className="workspace-canvas">
        <div className="canvas-toolbar">
          <div className="canvas-meta">
            <strong>{primaryName}</strong>
            <span className="mono-chip">{items.length} páginas</span>
            <span className="mono-chip">{formatBytes(totalBytes)}</span>
          </div>
          <div className="canvas-toolbar-btns">
            <input
              ref={addPdfRef}
              type="file"
              accept=".pdf,application/pdf"
              style={{ display: 'none' }}
              onChange={(e) => {
                const extra = e.target.files?.[0];
                if (extra) appendPdfFile(extra, { replace: false });
                e.target.value = '';
              }}
            />
            <button
              id="org-insert-pdf-btn"
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={() => addPdfRef.current?.click()}
            >
              <Plus size={15} />
              Añadir otro PDF
            </button>
            <button
              id="org-reverse-btn"
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={reverseOrder}
              title="Invertir el orden de todas las páginas"
            >
              <ArrowUpDown size={14} />
              Invertir orden
            </button>
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              onClick={() => setItems(originalPages)}
            >
              Restaurar
            </button>
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              onClick={() => {
                setSourceMap({});
                setItems([]);
              }}
            >
              Cambiar archivo
            </button>
          </div>
        </div>

        {loadingPages && items.length === 0 ? (
          <div className="loading-box">
            <Loader2 size={28} className="spin" />
            <span>Cargando miniaturas de páginas...</span>
          </div>
        ) : (
          <div className="thumb-grid">
            {items.map((item, idx) => (
              <div
                key={item.uid}
                id={`org-card-${idx + 1}`}
                className={`thumb-card ${dragIdx === idx ? 'dragging-item' : ''} ${
                  overIdx === idx && dragIdx !== idx ? 'drag-over' : ''
                }`}
                draggable
                onDragStart={() => setDragIdx(idx)}
                onDragOver={(e) => {
                  e.preventDefault();
                  setOverIdx(idx);
                }}
                onDragEnd={() => {
                  if (dragIdx !== null && overIdx !== null && dragIdx !== overIdx) {
                    moveItem(dragIdx, overIdx);
                  }
                  setDragIdx(null);
                  setOverIdx(null);
                }}
              >
                <div className="thumb-preview-wrap">
                  <img
                    src={item.thumbnail}
                    alt={`Página original ${item.originalNumber}`}
                    className="thumb-preview-img"
                    style={{ transform: `rotate(${item.rotationDelta}deg)` }}
                  />
                  <span className="thumb-badge-index">Pos. #{idx + 1}</span>
                  <span className="drag-grip-pill" title="Arrastra para mover">
                    <GripVertical size={13} />
                  </span>
                </div>

                <div className="thumb-info">
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6 }}>
                    <span className="thumb-title">Orig. pág. {item.originalNumber}</span>
                    <select
                      id={`org-pos-select-${idx + 1}`}
                      className="pos-jump-select"
                      aria-label={`Mover página ${idx + 1} a otra posición`}
                      title="Saltar directamente a otra posición"
                      value={idx}
                      onChange={(e) => moveItem(idx, parseInt(e.target.value, 10))}
                    >
                      {items.map((_, posIdx) => (
                        <option key={posIdx} value={posIdx}>
                          Ir a #{posIdx + 1}
                        </option>
                      ))}
                    </select>
                  </div>
                  <span className="thumb-meta">
                    {item.rotationDelta === 0 ? 'Sin rotación' : `Rotada ${item.rotationDelta}°`}
                  </span>
                </div>

                <div className="thumb-actions">
                  <button
                    type="button"
                    className="icon-btn"
                    onClick={() => rotateItem(item.uid, 90)}
                    title="Rotar 90° a la derecha"
                    aria-label={`Rotar página ${idx + 1}`}
                  >
                    <RotateCw size={14} />
                  </button>
                  <button
                    type="button"
                    className="icon-btn"
                    disabled={idx === 0}
                    onClick={() => moveItem(idx, idx - 1)}
                    title="Mover una posición antes"
                  >
                    <ArrowLeft size={14} />
                  </button>
                  <button
                    type="button"
                    className="icon-btn"
                    disabled={idx === items.length - 1}
                    onClick={() => moveItem(idx, idx + 1)}
                    title="Mover una posición después"
                  >
                    <ArrowRight size={14} />
                  </button>
                  <button
                    type="button"
                    className="icon-btn"
                    onClick={() => duplicateItem(idx)}
                    title="Duplicar página"
                  >
                    <Copy size={14} />
                  </button>
                  <button
                    type="button"
                    className="icon-btn danger"
                    onClick={() => deleteItem(item.uid)}
                    title="Eliminar página"
                  >
                    <Trash2 size={14} />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      <aside className="workspace-sidebar">
        <div className="sidebar-body">
          <h2 className="sidebar-title">Reordenar y Organizar</h2>

          <div className="info-box">
            <strong>¿Una página quedó fuera de lugar?</strong>
            <br />
            Arrastra su tarjeta a la nueva posición, usa el selector <strong>«Ir a #N»</strong> para
            moverla de golpe, o pulsa <strong>Invertir orden</strong> si el escáner guardó el PDF al
            revés.
          </div>

          <div className="field-group">
            <span className="field-label">Acciones globales</span>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
              <button
                id="rotate-all-left-btn"
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={() => rotateAll(-90)}
              >
                <RotateCcw size={15} />
                -90° Izq.
              </button>
              <button
                id="rotate-all-right-btn"
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={() => rotateAll(90)}
              >
                <RotateCw size={15} />
                +90° Der.
              </button>
            </div>
            <button
              type="button"
              className="btn btn-secondary btn-sm btn-full"
              onClick={reverseOrder}
            >
              <ArrowUpDown size={15} />
              Invertir orden (Z → A)
            </button>
          </div>
        </div>

        <div className="sidebar-footer">
          <button
            id="run-organize-btn"
            type="button"
            className="btn btn-primary btn-lg btn-full"
            disabled={processing || items.length === 0}
            onClick={handleSave}
          >
            {processing ? (
              <>
                <Loader2 size={18} className="spin" />
                Guardando PDF...
              </>
            ) : (
              <>
                <LayoutGrid size={18} />
                Guardar PDF reordenado ({items.length})
              </>
            )}
          </button>
        </div>
      </aside>
    </div>
  );
}
