import { useEffect, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight, Eraser, Loader2, PenTool, Upload } from 'lucide-react';
import Dropzone from '../Dropzone';
import ResultView from '../ResultView';
import {
  createSamplePdf,
  formatBytes,
  renderPdfPages,
  signPdf,
  triggerDownload,
} from '../../utils/pdfEngine';

const INK_COLORS = [
  { hex: '#18181b', label: 'Negro' },
  { hex: '#1d4ed8', label: 'Azul bolígrafo' },
  { hex: '#b91c1c', label: 'Rojo' },
];

export default function SignTool({
  tool,
  initialFile,
  onConsumeInitial,
  onChainToTool,
  notify,
}) {
  const [file, setFile] = useState(null);
  const [pages, setPages] = useState([]);
  const [pageIndex, setPageIndex] = useState(0);
  const [loadingPages, setLoadingPages] = useState(false);

  // Signature creation mode: 'draw' | 'type' | 'upload'
  const [sigMode, setSigMode] = useState('draw');
  const [inkColor, setInkColor] = useState('#1d4ed8');
  const [typedName, setTypedName] = useState('');
  const [signatureDataUrl, setSignatureDataUrl] = useState('');
  const [hasDrawing, setHasDrawing] = useState(false);

  // Placement state (normalized 0..1 on page)
  const [pos, setPos] = useState({ x: 0.58, y: 0.78 });
  const [widthRatio, setWidthRatio] = useState(0.28);
  const [applyAllPages, setApplyAllPages] = useState(false);

  const [processing, setProcessing] = useState(false);
  const [result, setResult] = useState(null);

  const padRef = useRef(null);
  const drawingRef = useRef(false);
  const pageFrameRef = useRef(null);
  const draggingSigRef = useRef(false);
  const uploadSigRef = useRef(null);

  const loadFile = async (pdfFile) => {
    if (!pdfFile) return;
    setLoadingPages(true);
    setFile(pdfFile);
    try {
      const rendered = await renderPdfPages(pdfFile, { targetWidth: 540 });
      setPages(rendered);
      setPageIndex(0);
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

  // Generate transparent PNG when typing signature
  useEffect(() => {
    if (sigMode !== 'type') return;
    const clean = typedName.trim();
    if (!clean) {
      setSignatureDataUrl('');
      return;
    }
    const canvas = document.createElement('canvas');
    canvas.width = 640;
    canvas.height = 180;
    const ctx = canvas.getContext('2d');
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.fillStyle = inkColor;
    ctx.font = 'italic 62px Georgia, "Times New Roman", serif';
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'center';
    ctx.fillText(clean, canvas.width / 2, canvas.height / 2);
    setSignatureDataUrl(canvas.toDataURL('image/png'));
  }, [sigMode, typedName, inkColor]);

  // Drawing pad pointer handlers
  const getPadPoint = (e) => {
    const canvas = padRef.current;
    const rect = canvas.getBoundingClientRect();
    return {
      x: ((e.clientX - rect.left) / rect.width) * canvas.width,
      y: ((e.clientY - rect.top) / rect.height) * canvas.height,
    };
  };

  const onPadDown = (e) => {
    const canvas = padRef.current;
    if (!canvas) return;
    canvas.setPointerCapture(e.pointerId);
    drawingRef.current = true;
    const ctx = canvas.getContext('2d');
    const pt = getPadPoint(e);
    ctx.strokeStyle = inkColor;
    ctx.lineWidth = 4.2;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.beginPath();
    ctx.moveTo(pt.x, pt.y);
  };

  const onPadMove = (e) => {
    if (!drawingRef.current || !padRef.current) return;
    const ctx = padRef.current.getContext('2d');
    const pt = getPadPoint(e);
    ctx.lineTo(pt.x, pt.y);
    ctx.stroke();
    setHasDrawing(true);
  };

  const onPadUp = () => {
    if (!drawingRef.current || !padRef.current) return;
    drawingRef.current = false;
    setSignatureDataUrl(padRef.current.toDataURL('image/png'));
  };

  const clearPad = () => {
    const canvas = padRef.current;
    if (canvas) {
      const ctx = canvas.getContext('2d');
      ctx.clearRect(0, 0, canvas.width, canvas.height);
    }
    setHasDrawing(false);
    setSignatureDataUrl('');
  };

  const handleSignatureUpload = (fileObj) => {
    if (!fileObj || !fileObj.type.startsWith('image/')) {
      notify('Sube una imagen PNG o JPG con tu firma.', 'error');
      return;
    }
    const url = URL.createObjectURL(fileObj);
    const img = new Image();
    img.onload = () => {
      const canvas = document.createElement('canvas');
      canvas.width = img.naturalWidth;
      canvas.height = img.naturalHeight;
      const ctx = canvas.getContext('2d');
      ctx.drawImage(img, 0, 0);
      setSignatureDataUrl(canvas.toDataURL('image/png'));
      URL.revokeObjectURL(url);
    };
    img.src = url;
  };

  // Click or drag on PDF preview to reposition signature
  const updatePosFromPointer = (clientX, clientY) => {
    const frame = pageFrameRef.current;
    if (!frame) return;
    const rect = frame.getBoundingClientRect();
    const relX = (clientX - rect.left) / rect.width - widthRatio / 2;
    const relY = (clientY - rect.top) / rect.height - 0.04;
    setPos({
      x: Math.min(Math.max(0.02, relX), 1 - widthRatio - 0.02),
      y: Math.min(Math.max(0.02, relY), 0.9),
    });
  };

  const handleApply = async () => {
    if (!signatureDataUrl) {
      notify('Primero dibuja, escribe o sube tu firma.', 'error');
      return;
    }
    setProcessing(true);
    try {
      const res = await signPdf(file, {
        signatureDataUrl,
        targetPage: pageIndex + 1,
        applyAllPages,
        xRatio: pos.x,
        yRatio: pos.y,
        widthRatio,
      });
      setResult(res);
      triggerDownload(res.blob, res.filename);
    } catch (err) {
      notify(err.message || 'Error al firmar el PDF.', 'error');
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

  const currentPage = pages[pageIndex];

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
            <span>Preparando documento para firmar...</span>
          </div>
        ) : (
          <div className="wm-preview-stage">
            <div
              ref={pageFrameRef}
              id="sign-page-preview"
              className="sig-page-frame"
              onClick={(e) => {
                if (signatureDataUrl) updatePosFromPointer(e.clientX, e.clientY);
              }}
              onPointerMove={(e) => {
                if (draggingSigRef.current) updatePosFromPointer(e.clientX, e.clientY);
              }}
              onPointerUp={() => {
                draggingSigRef.current = false;
              }}
            >
              <img src={currentPage.thumbnail} alt={`Página ${pageIndex + 1}`} />

              {signatureDataUrl && (
                <div
                  id="placed-signature"
                  className="sig-placed"
                  style={{
                    left: `${pos.x * 100}%`,
                    top: `${pos.y * 100}%`,
                    width: `${widthRatio * 100}%`,
                  }}
                  onPointerDown={(e) => {
                    e.stopPropagation();
                    draggingSigRef.current = true;
                  }}
                >
                  <img src={signatureDataUrl} alt="Tu firma" />
                </div>
              )}
            </div>

            <span className="field-helper">
              Haz clic o arrastra la firma sobre el documento para elegir su ubicación exacta.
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
                  Página {pageIndex + 1} / {pages.length}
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
          <h2 className="sidebar-title">Crear firma</h2>

          <div className="segmented">
            <button
              id="sig-mode-draw"
              type="button"
              className={`segmented-btn ${sigMode === 'draw' ? 'active' : ''}`}
              onClick={() => setSigMode('draw')}
            >
              Dibujar
            </button>
            <button
              id="sig-mode-type"
              type="button"
              className={`segmented-btn ${sigMode === 'type' ? 'active' : ''}`}
              onClick={() => setSigMode('type')}
            >
              Escribir
            </button>
            <button
              id="sig-mode-upload"
              type="button"
              className={`segmented-btn ${sigMode === 'upload' ? 'active' : ''}`}
              onClick={() => setSigMode('upload')}
            >
              Imagen
            </button>
          </div>

          {sigMode === 'draw' && (
            <div className="field-group">
              <div className="field-label">
                <span>Traza tu firma</span>
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  style={{ padding: '2px 8px' }}
                  onClick={clearPad}
                >
                  <Eraser size={13} />
                  Borrar
                </button>
              </div>
              <div className="sig-pad-wrap">
                <canvas
                  ref={padRef}
                  id="sig-pad-canvas"
                  className="sig-pad-canvas"
                  width={560}
                  height={240}
                  onPointerDown={onPadDown}
                  onPointerMove={onPadMove}
                  onPointerUp={onPadUp}
                  onPointerLeave={onPadUp}
                />
                {!hasDrawing && (
                  <span className="sig-pad-placeholder">Dibuja aquí con mouse o dedo</span>
                )}
              </div>
            </div>
          )}

          {sigMode === 'type' && (
            <div className="field-group">
              <label className="field-label" htmlFor="sig-type-input">
                Escribe tu nombre o firma
              </label>
              <input
                id="sig-type-input"
                type="text"
                className="text-input"
                placeholder="Ej: María López"
                value={typedName}
                onChange={(e) => setTypedName(e.target.value)}
              />
            </div>
          )}

          {sigMode === 'upload' && (
            <div className="field-group">
              <input
                ref={uploadSigRef}
                type="file"
                accept="image/png,image/jpeg"
                style={{ display: 'none' }}
                onChange={(e) => {
                  handleSignatureUpload(e.target.files?.[0]);
                  e.target.value = '';
                }}
              />
              <button
                type="button"
                className="btn btn-secondary btn-full"
                onClick={() => uploadSigRef.current?.click()}
              >
                <Upload size={16} />
                Subir imagen de firma (PNG/JPG)
              </button>
            </div>
          )}

          {sigMode !== 'upload' && (
            <div className="field-group">
              <span className="field-label">Color de tinta</span>
              <div className="swatch-row">
                {INK_COLORS.map((c) => (
                  <button
                    key={c.hex}
                    type="button"
                    className={`swatch-btn ${inkColor === c.hex ? 'active' : ''}`}
                    title={c.label}
                    onClick={() => setInkColor(c.hex)}
                  >
                    <span className="swatch-dot" style={{ backgroundColor: c.hex }} />
                  </button>
                ))}
              </div>
            </div>
          )}

          <div className="field-group">
            <label className="field-label" htmlFor="sig-width-range">
              <span>Tamaño de firma</span>
              <span className="mono-chip">{Math.round(widthRatio * 100)}%</span>
            </label>
            <input
              id="sig-width-range"
              type="range"
              className="range-input"
              min={0.14}
              max={0.5}
              step={0.02}
              value={widthRatio}
              onChange={(e) => setWidthRatio(parseFloat(e.target.value))}
            />
          </div>

          <label className="checkbox-row">
            <input
              type="checkbox"
              checked={applyAllPages}
              onChange={(e) => setApplyAllPages(e.target.checked)}
            />
            <span>Aplicar firma en todas las páginas</span>
          </label>
        </div>

        <div className="sidebar-footer">
          <button
            id="run-sign-btn"
            type="button"
            className="btn btn-primary btn-lg btn-full"
            disabled={processing || !signatureDataUrl}
            onClick={handleApply}
          >
            {processing ? (
              <>
                <Loader2 size={18} className="spin" />
                Firmando PDF...
              </>
            ) : (
              <>
                <PenTool size={18} />
                Firmar y descargar PDF
              </>
            )}
          </button>
        </div>
      </aside>
    </div>
  );
}
