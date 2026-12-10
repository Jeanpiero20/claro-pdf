import { useEffect, useRef, useState } from 'react';
import { Camera, FilePlus2, Loader2, Sparkles, Trash2, Upload } from 'lucide-react';
import ResultView from '../ResultView';
import { createSampleImages, imagesToPdf, triggerDownload } from '../../utils/pdfEngine';

async function applyScanFilterToFile(file, filterMode) {
  if (filterMode === 'original') return file;
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = reject;
      el.src = url;
    });
    const canvas = document.createElement('canvas');
    canvas.width = img.naturalWidth;
    canvas.height = img.naturalHeight;
    const ctx = canvas.getContext('2d');
    ctx.filter =
      filterMode === 'bw'
        ? 'grayscale(100%) contrast(155%) brightness(108%)'
        : 'contrast(120%) saturate(112%) brightness(104%)';
    ctx.drawImage(img, 0, 0);
    const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.9));
    return new File([blob], file.name.replace(/\.[^/.]+$/, '.jpg'), { type: 'image/jpeg' });
  } finally {
    URL.revokeObjectURL(url);
  }
}

export default function ScanToPdfTool({ tool, onChainToTool, notify }) {
  const [captures, setCaptures] = useState([]);
  const [filterMode, setFilterMode] = useState('bw'); // 'bw' | 'enhanced' | 'original'
  const [cameraActive, setCameraActive] = useState(false);
  const [processing, setProcessing] = useState(false);
  const [result, setResult] = useState(null);

  const videoRef = useRef(null);
  const streamRef = useRef(null);
  const uploadRef = useRef(null);

  const stopCamera = () => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((tr) => tr.stop());
      streamRef.current = null;
    }
    setCameraActive(false);
  };

  useEffect(() => () => stopCamera(), []);

  const startCamera = async () => {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: 'environment' },
      });
      streamRef.current = stream;
      setCameraActive(true);
      setTimeout(() => {
        if (videoRef.current) videoRef.current.srcObject = stream;
      }, 60);
    } catch {
      notify('No se pudo acceder a la cámara. Puedes subir fotos de documentos directamente.', 'error');
    }
  };

  const snapPhoto = () => {
    const video = videoRef.current;
    if (!video || !video.videoWidth) return;
    const canvas = document.createElement('canvas');
    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;
    canvas.getContext('2d').drawImage(video, 0, 0);
    canvas.toBlob((blob) => {
      if (!blob) return;
      const file = new File([blob], `escaneo-${captures.length + 1}.jpg`, { type: 'image/jpeg' });
      setCaptures((prev) => [
        ...prev,
        { uid: `${Date.now()}-${Math.random()}`, file, previewUrl: URL.createObjectURL(file) },
      ]);
    }, 'image/jpeg', 0.92);
  };

  const addFiles = (files) => {
    const valid = Array.from(files || []).filter((f) => f.type.startsWith('image/'));
    if (!valid.length) return;
    setCaptures((prev) => [
      ...prev,
      ...valid.map((file) => ({
        uid: `${Date.now()}-${Math.random()}`,
        file,
        previewUrl: URL.createObjectURL(file),
      })),
    ]);
  };

  const handleLoadSamples = async () => {
    const imgs = await createSampleImages();
    addFiles(imgs);
  };

  const handleBuildPdf = async () => {
    if (!captures.length) return;
    setProcessing(true);
    try {
      const processedFiles = [];
      for (const c of captures) {
        processedFiles.push(await applyScanFilterToFile(c.file, filterMode));
      }
      const res = await imagesToPdf(processedFiles, {
        pageSize: 'a4',
        orientation: 'portrait',
        margin: 'small',
      });
      res.filename = 'claropdf-escaneado.pdf';
      res.summary = `${processedFiles.length} ${processedFiles.length === 1 ? 'página escaneada' : 'páginas escaneadas'} guardadas en PDF`;
      stopCamera();
      setResult(res);
      triggerDownload(res.blob, res.filename);
    } catch (err) {
      notify(`Error al crear el PDF escaneado: ${err.message}`, 'error');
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
          setCaptures([]);
        }}
        onChainToTool={onChainToTool}
      />
    );
  }

  return (
    <div className="workspace-layout">
      <div className="workspace-canvas">
        <div className="canvas-toolbar">
          <div className="canvas-meta">
            <span className="mono-chip">{captures.length} páginas capturadas</span>
          </div>
          <div className="canvas-toolbar-btns">
            <input
              ref={uploadRef}
              type="file"
              accept="image/*"
              capture="environment"
              multiple
              style={{ display: 'none' }}
              onChange={(e) => {
                addFiles(e.target.files);
                e.target.value = '';
              }}
            />
            {!cameraActive ? (
              <button type="button" className="btn btn-secondary btn-sm" onClick={startCamera}>
                <Camera size={15} />
                Usar cámara
              </button>
            ) : (
              <button type="button" className="btn btn-secondary btn-sm" onClick={stopCamera}>
                Detener cámara
              </button>
            )}
            <button type="button" className="btn btn-secondary btn-sm" onClick={() => uploadRef.current?.click()}>
              <Upload size={15} />
              Subir foto
            </button>
            <button id="load-sample-btn" type="button" className="btn btn-ghost btn-sm" onClick={handleLoadSamples}>
              <Sparkles size={14} />
              Cargar ejemplo
            </button>
          </div>
        </div>

        {cameraActive && (
          <div className="text-page-card" style={{ padding: 14, textAlign: 'center' }}>
            <video
              ref={videoRef}
              autoPlay
              playsInline
              style={{ width: '100%', maxHeight: 340, borderRadius: 10, background: '#000' }}
            />
            <div style={{ marginTop: 12 }}>
              <button type="button" className="btn btn-primary" onClick={snapPhoto}>
                <Camera size={16} />
                Capturar página
              </button>
            </div>
          </div>
        )}

        {captures.length === 0 && !cameraActive ? (
          <div className="loading-box">
            <Camera size={36} />
            <p style={{ margin: 0 }}>
              Abre tu cámara o sube fotos de documentos para mejorar el contraste y crear un PDF.
            </p>
          </div>
        ) : (
          <div className="thumb-grid">
            {captures.map((c, idx) => (
              <div key={c.uid} className="thumb-card">
                <div className="thumb-preview-wrap">
                  <img
                    src={c.previewUrl}
                    alt={`Escaneo ${idx + 1}`}
                    className="thumb-preview-img"
                    style={{
                      filter:
                        filterMode === 'bw'
                          ? 'grayscale(100%) contrast(150%)'
                          : filterMode === 'enhanced'
                            ? 'contrast(118%) saturate(112%)'
                            : 'none',
                    }}
                  />
                  <span className="thumb-badge-index">Pág. {idx + 1}</span>
                </div>
                <div className="thumb-actions">
                  <span className="thumb-meta">{c.file.name}</span>
                  <button
                    type="button"
                    className="icon-btn danger"
                    onClick={() => setCaptures((prev) => prev.filter((x) => x.uid !== c.uid))}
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
          <h2 className="sidebar-title">Escanea a PDF</h2>
          <div className="field-group">
            <span className="field-label">Filtro de escaneo</span>
            <div className="segmented">
              <button
                type="button"
                className={`segmented-btn ${filterMode === 'bw' ? 'active' : ''}`}
                onClick={() => setFilterMode('bw')}
              >
                B/N Nítido
              </button>
              <button
                type="button"
                className={`segmented-btn ${filterMode === 'enhanced' ? 'active' : ''}`}
                onClick={() => setFilterMode('enhanced')}
              >
                Mejorado
              </button>
              <button
                type="button"
                className={`segmented-btn ${filterMode === 'original' ? 'active' : ''}`}
                onClick={() => setFilterMode('original')}
              >
                Original
              </button>
            </div>
          </div>

          <div className="info-box">
            Aplica mejora automática de contraste para fotos de apuntes, facturas o documentos y
            expórtalas como un PDF limpio listo para enviar o aplicar OCR.
          </div>
        </div>

        <div className="sidebar-footer">
          <button
            id="run-scan-btn"
            type="button"
            className="btn btn-primary btn-lg btn-full"
            disabled={processing || captures.length === 0}
            onClick={handleBuildPdf}
          >
            {processing ? (
              <>
                <Loader2 size={18} className="spin" />
                Generando PDF...
              </>
            ) : (
              <>
                <FilePlus2 size={18} />
                Crear PDF ({captures.length})
              </>
            )}
          </button>
        </div>
      </aside>
    </div>
  );
}
