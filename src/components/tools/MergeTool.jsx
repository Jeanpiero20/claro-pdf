import { useEffect, useRef, useState } from 'react';
import {
  ArrowDownAZ,
  ArrowLeft,
  ArrowRight,
  ArrowUpZA,
  Combine,
  Loader2,
  Plus,
  Trash2,
} from 'lucide-react';
import Dropzone from '../Dropzone';
import ResultView from '../ResultView';
import {
  createSamplePdf,
  formatBytes,
  inspectPdfSummary,
  mergePdfs,
  triggerDownload,
} from '../../utils/pdfEngine';

export default function MergeTool({ tool, initialFile, onConsumeInitial, onChainToTool, notify }) {
  const [items, setItems] = useState([]);
  const [loadingFiles, setLoadingFiles] = useState(false);
  const [processing, setProcessing] = useState(false);
  const [result, setResult] = useState(null);
  const [dragIdx, setDragIdx] = useState(null);
  const [overIdx, setOverIdx] = useState(null);
  const addMoreRef = useRef(null);

  const addFiles = async (fileList) => {
    const pdfs = fileList.filter(
      (f) => f.type === 'application/pdf' || f.name.toLowerCase().endsWith('.pdf')
    );
    if (!pdfs.length) {
      notify('Por favor selecciona archivos con formato PDF.', 'error');
      return;
    }

    setLoadingFiles(true);
    try {
      const prepared = [];
      for (const file of pdfs) {
        const { pageCount, thumbnail } = await inspectPdfSummary(file);
        prepared.push({
          uid: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
          file,
          name: file.name,
          size: file.size,
          pageCount,
          thumbnail,
        });
      }
      setItems((prev) => [...prev, ...prepared]);
    } catch (err) {
      notify(`No se pudo leer uno de los PDF: ${err.message}`, 'error');
    } finally {
      setLoadingFiles(false);
    }
  };

  useEffect(() => {
    if (initialFile) {
      addFiles([initialFile]);
      onConsumeInitial();
    }
  }, [initialFile]);

  const handleLoadSamples = async () => {
    setLoadingFiles(true);
    try {
      const [s1, s2] = await Promise.all([createSamplePdf(0), createSamplePdf(1)]);
      await addFiles([s1, s2]);
    } finally {
      setLoadingFiles(false);
    }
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

  const sortItems = (direction) => {
    setItems((prev) =>
      [...prev].sort((a, b) =>
        direction === 'asc' ? a.name.localeCompare(b.name) : b.name.localeCompare(a.name)
      )
    );
  };

  const handleMerge = async () => {
    if (items.length < 2) {
      notify('Añade al menos 2 archivos PDF para unirlos.', 'error');
      return;
    }
    setProcessing(true);
    try {
      const res = await mergePdfs(items.map((it) => it.file));
      setResult(res);
      triggerDownload(res.blob, res.filename);
    } catch (err) {
      notify(`Error al unir los PDF: ${err.message}`, 'error');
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
          setItems([]);
        }}
        onChainToTool={onChainToTool}
      />
    );
  }

  if (items.length === 0 && !loadingFiles) {
    return (
      <Dropzone
        tool={tool}
        onFilesSelected={addFiles}
        onLoadSample={handleLoadSamples}
        sampleLabel="Cargar 2 PDFs de ejemplo"
        loadingSample={loadingFiles}
      />
    );
  }

  const totalPages = items.reduce((acc, it) => acc + it.pageCount, 0);
  const totalSize = items.reduce((acc, it) => acc + it.size, 0);

  return (
    <div className="workspace-layout">
      <div className="workspace-canvas">
        <div className="canvas-toolbar">
          <div className="canvas-meta">
            <span className="mono-chip">{items.length} archivos</span>
            <span className="mono-chip">{totalPages} páginas</span>
            <span className="mono-chip">{formatBytes(totalSize)}</span>
          </div>

          <div className="canvas-toolbar-btns">
            <input
              ref={addMoreRef}
              type="file"
              accept=".pdf,application/pdf"
              multiple
              style={{ display: 'none' }}
              onChange={(e) => {
                addFiles(Array.from(e.target.files || []));
                e.target.value = '';
              }}
            />
            <button
              id="merge-add-more-btn"
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={() => addMoreRef.current?.click()}
            >
              <Plus size={15} />
              Añadir más PDF
            </button>
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              onClick={() => sortItems('asc')}
              title="Ordenar A-Z"
            >
              <ArrowDownAZ size={15} />
            </button>
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              onClick={() => sortItems('desc')}
              title="Ordenar Z-A"
            >
              <ArrowUpZA size={15} />
            </button>
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              onClick={() => setItems([])}
            >
              Limpiar
            </button>
          </div>
        </div>

        {loadingFiles && items.length === 0 ? (
          <div className="loading-box">
            <Loader2 size={28} className="spin" />
            <span>Generando miniaturas...</span>
          </div>
        ) : (
          <div className="thumb-grid">
            {items.map((item, idx) => (
              <div
                key={item.uid}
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
                    alt={`Vista previa de ${item.name}`}
                    className="thumb-preview-img"
                  />
                  <span className="thumb-badge-index">#{idx + 1}</span>
                </div>

                <div className="thumb-info">
                  <span className="thumb-title" title={item.name}>
                    {item.name}
                  </span>
                  <span className="thumb-meta">
                    {item.pageCount} {item.pageCount === 1 ? 'pág.' : 'págs.'} ·{' '}
                    {formatBytes(item.size)}
                  </span>
                </div>

                <div className="thumb-actions">
                  <div style={{ display: 'flex', gap: 4 }}>
                    <button
                      type="button"
                      className="icon-btn"
                      disabled={idx === 0}
                      onClick={() => moveItem(idx, idx - 1)}
                      title="Mover antes"
                      aria-label={`Mover ${item.name} antes`}
                    >
                      <ArrowLeft size={14} />
                    </button>
                    <button
                      type="button"
                      className="icon-btn"
                      disabled={idx === items.length - 1}
                      onClick={() => moveItem(idx, idx + 1)}
                      title="Mover después"
                      aria-label={`Mover ${item.name} después`}
                    >
                      <ArrowRight size={14} />
                    </button>
                  </div>
                  <button
                    type="button"
                    className="icon-btn danger"
                    onClick={() => setItems((prev) => prev.filter((x) => x.uid !== item.uid))}
                    title="Quitar archivo"
                    aria-label={`Quitar ${item.name}`}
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
          <h2 className="sidebar-title">Unir PDF</h2>
          <div className="info-box">
            Arrastra las tarjetas o usa las flechas para cambiar el orden en que aparecerán los
            documentos en el PDF final.
          </div>

          {items.length < 2 && (
            <div className="info-box" style={{ borderColor: '#fecaca', background: '#fef2f2', color: '#991b1b' }}>
              Necesitas al menos <strong>2 archivos PDF</strong> para combinarlos. Pulsa «Añadir más
              PDF» arriba.
            </div>
          )}
        </div>

        <div className="sidebar-footer">
          <button
            id="run-merge-btn"
            type="button"
            className="btn btn-primary btn-lg btn-full"
            disabled={processing || items.length < 2}
            onClick={handleMerge}
          >
            {processing ? (
              <>
                <Loader2 size={18} className="spin" />
                Uniendo archivos...
              </>
            ) : (
              <>
                <Combine size={18} />
                Unir {items.length} PDFs
              </>
            )}
          </button>
        </div>
      </aside>
    </div>
  );
}
