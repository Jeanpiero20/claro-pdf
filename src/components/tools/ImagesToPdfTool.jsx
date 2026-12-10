import { useEffect, useRef, useState } from 'react';
import { ArrowLeft, ArrowRight, ImagePlus, Loader2, Plus, Trash2 } from 'lucide-react';
import Dropzone from '../Dropzone';
import ResultView from '../ResultView';
import {
  createSampleImages,
  formatBytes,
  imagesToPdf,
  triggerDownload,
} from '../../utils/pdfEngine';

export default function ImagesToPdfTool({ tool, onChainToTool, notify }) {
  const [items, setItems] = useState([]);
  const [pageSize, setPageSize] = useState('a4'); // 'a4' | 'letter' | 'fit'
  const [orientation, setOrientation] = useState('portrait'); // 'portrait' | 'landscape'
  const [margin, setMargin] = useState('small'); // 'none' | 'small' | 'large'
  const [loadingSample, setLoadingSample] = useState(false);
  const [processing, setProcessing] = useState(false);
  const [result, setResult] = useState(null);
  const [dragIdx, setDragIdx] = useState(null);
  const [overIdx, setOverIdx] = useState(null);
  const addMoreRef = useRef(null);

  useEffect(() => {
    return () => {
      items.forEach((it) => URL.revokeObjectURL(it.previewUrl));
    };
  }, []);

  const addImages = (fileList) => {
    const valid = fileList.filter((f) => f.type.startsWith('image/'));
    if (!valid.length) {
      notify('Selecciona imágenes en formato JPG, PNG o WebP.', 'error');
      return;
    }
    const prepared = valid.map((file) => ({
      uid: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      file,
      name: file.name,
      size: file.size,
      previewUrl: URL.createObjectURL(file),
    }));
    setItems((prev) => [...prev, ...prepared]);
  };

  const handleLoadSamples = async () => {
    setLoadingSample(true);
    try {
      const imgs = await createSampleImages();
      addImages(imgs);
    } finally {
      setLoadingSample(false);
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

  const removeItem = (uid) => {
    setItems((prev) => {
      const target = prev.find((x) => x.uid === uid);
      if (target) URL.revokeObjectURL(target.previewUrl);
      return prev.filter((x) => x.uid !== uid);
    });
  };

  const handleConvert = async () => {
    setProcessing(true);
    try {
      const res = await imagesToPdf(
        items.map((it) => it.file),
        { pageSize, orientation, margin }
      );
      setResult(res);
      triggerDownload(res.blob, res.filename);
    } catch (err) {
      notify(`Error al convertir imágenes: ${err.message}`, 'error');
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
          items.forEach((it) => URL.revokeObjectURL(it.previewUrl));
          setItems([]);
        }}
        onChainToTool={onChainToTool}
      />
    );
  }

  if (items.length === 0) {
    return (
      <Dropzone
        tool={tool}
        onFilesSelected={addImages}
        onLoadSample={handleLoadSamples}
        sampleLabel="Cargar 2 imágenes de ejemplo"
        loadingSample={loadingSample}
      />
    );
  }

  const totalSize = items.reduce((acc, it) => acc + it.size, 0);

  return (
    <div className="workspace-layout">
      <div className="workspace-canvas">
        <div className="canvas-toolbar">
          <div className="canvas-meta">
            <span className="mono-chip">
              {items.length} {items.length === 1 ? 'imagen' : 'imágenes'}
            </span>
            <span className="mono-chip">{formatBytes(totalSize)}</span>
          </div>

          <div className="canvas-toolbar-btns">
            <input
              ref={addMoreRef}
              type="file"
              accept="image/jpeg,image/png,image/webp"
              multiple
              style={{ display: 'none' }}
              onChange={(e) => {
                addImages(Array.from(e.target.files || []));
                e.target.value = '';
              }}
            />
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={() => addMoreRef.current?.click()}
            >
              <Plus size={15} />
              Añadir más imágenes
            </button>
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              onClick={() => {
                items.forEach((it) => URL.revokeObjectURL(it.previewUrl));
                setItems([]);
              }}
            >
              Limpiar
            </button>
          </div>
        </div>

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
                <img src={item.previewUrl} alt={item.name} className="thumb-preview-img" />
                <span className="thumb-badge-index">#{idx + 1}</span>
              </div>

              <div className="thumb-info">
                <span className="thumb-title" title={item.name}>
                  {item.name}
                </span>
                <span className="thumb-meta">{formatBytes(item.size)}</span>
              </div>

              <div className="thumb-actions">
                <div style={{ display: 'flex', gap: 4 }}>
                  <button
                    type="button"
                    className="icon-btn"
                    disabled={idx === 0}
                    onClick={() => moveItem(idx, idx - 1)}
                    title="Mover antes"
                  >
                    <ArrowLeft size={14} />
                  </button>
                  <button
                    type="button"
                    className="icon-btn"
                    disabled={idx === items.length - 1}
                    onClick={() => moveItem(idx, idx + 1)}
                    title="Mover después"
                  >
                    <ArrowRight size={14} />
                  </button>
                </div>
                <button
                  type="button"
                  className="icon-btn danger"
                  onClick={() => removeItem(item.uid)}
                  title="Quitar imagen"
                >
                  <Trash2 size={14} />
                </button>
              </div>
            </div>
          ))}
        </div>
      </div>

      <aside className="workspace-sidebar">
        <div className="sidebar-body">
          <h2 className="sidebar-title">Configuración del PDF</h2>

          <div className="field-group">
            <label className="field-label" htmlFor="img-pagesize-select">
              Tamaño de página
            </label>
            <select
              id="img-pagesize-select"
              className="select-input"
              value={pageSize}
              onChange={(e) => setPageSize(e.target.value)}
            >
              <option value="a4">A4 (210 × 297 mm)</option>
              <option value="letter">Carta / Letter</option>
              <option value="fit">Ajustar al tamaño original</option>
            </select>
          </div>

          {pageSize !== 'fit' && (
            <div className="field-group">
              <span className="field-label">Orientación</span>
              <div className="segmented">
                <button
                  type="button"
                  className={`segmented-btn ${orientation === 'portrait' ? 'active' : ''}`}
                  onClick={() => setOrientation('portrait')}
                >
                  Vertical
                </button>
                <button
                  type="button"
                  className={`segmented-btn ${orientation === 'landscape' ? 'active' : ''}`}
                  onClick={() => setOrientation('landscape')}
                >
                  Horizontal
                </button>
              </div>
            </div>
          )}

          <div className="field-group">
            <span className="field-label">Márgenes</span>
            <div className="segmented">
              <button
                type="button"
                className={`segmented-btn ${margin === 'none' ? 'active' : ''}`}
                onClick={() => setMargin('none')}
              >
                Ninguno
              </button>
              <button
                type="button"
                className={`segmented-btn ${margin === 'small' ? 'active' : ''}`}
                onClick={() => setMargin('small')}
              >
                Pequeño
              </button>
              <button
                type="button"
                className={`segmented-btn ${margin === 'large' ? 'active' : ''}`}
                onClick={() => setMargin('large')}
              >
                Amplio
              </button>
            </div>
          </div>
        </div>

        <div className="sidebar-footer">
          <button
            id="run-img2pdf-btn"
            type="button"
            className="btn btn-primary btn-lg btn-full"
            disabled={processing || items.length === 0}
            onClick={handleConvert}
          >
            {processing ? (
              <>
                <Loader2 size={18} className="spin" />
                Creando PDF...
              </>
            ) : (
              <>
                <ImagePlus size={18} />
                Convertir a PDF
              </>
            )}
          </button>
        </div>
      </aside>
    </div>
  );
}
