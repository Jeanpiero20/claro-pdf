import { useEffect, useState } from 'react';
import { Cpu, Loader2, Minimize2, Server } from 'lucide-react';
import Dropzone from '../Dropzone';
import ResultView from '../ResultView';
import { compressPdfServer } from '../../utils/apiClient';
import {
  compressPdf,
  createSamplePdf,
  formatBytes,
  inspectPdfSummary,
  triggerDownload,
} from '../../utils/pdfEngine';

const LEVELS = [
  {
    id: 'recommended',
    title: 'Compresión recomendada',
    badge: 'Equilibrada',
    desc: 'Equilibrio óptimo entre nitidez y peso (~150 DPI en imágenes).',
  },
  {
    id: 'extreme',
    title: 'Compresión extrema',
    badge: 'Menor peso',
    desc: 'Máximo ahorro de megabytes para correo o formularios con límite estricto.',
  },
  {
    id: 'basic',
    title: 'Alta calidad / Estructural',
    badge: 'Máx. fidelidad',
    desc: 'Conserva nitidez de impresión (300 DPI) y limpia objetos redundantes.',
  },
];

export default function CompressTool({
  tool,
  backendStatus,
  initialFile,
  onConsumeInitial,
  onChainToTool,
  notify,
}) {
  const gsAvailable = Boolean(backendStatus?.online && backendStatus?.engines?.ghostscript);

  const [file, setFile] = useState(null);
  const [summary, setSummary] = useState(null);
  const [loadingFile, setLoadingFile] = useState(false);
  const [level, setLevel] = useState('recommended');
  const [engineMode, setEngineMode] = useState('auto'); // 'auto' | 'local'
  const [processing, setProcessing] = useState(false);
  const [progress, setProgress] = useState('');
  const [result, setResult] = useState(null);

  const useServerEngine = gsAvailable && engineMode !== 'local';

  const loadFile = async (pdfFile) => {
    if (!pdfFile) return;
    setLoadingFile(true);
    setFile(pdfFile);
    try {
      const info = await inspectPdfSummary(pdfFile);
      setSummary(info);
    } catch (err) {
      notify(`No se pudo abrir el PDF: ${err.message}`, 'error');
      setFile(null);
    } finally {
      setLoadingFile(false);
    }
  };

  useEffect(() => {
    if (initialFile) {
      loadFile(initialFile);
      onConsumeInitial();
    }
  }, [initialFile]);

  const handleLoadSample = async () => {
    setLoadingFile(true);
    try {
      const sample = await createSamplePdf(0);
      await loadFile(sample);
    } finally {
      setLoadingFile(false);
    }
  };

  const handleCompress = async () => {
    setProcessing(true);
    setProgress('');
    try {
      const res = useServerEngine
        ? await compressPdfServer(file, level)
        : await compressPdf(file, { level }, (done, total) => {
            setProgress(`${done} / ${total}`);
          });
      setResult(res);
      triggerDownload(res.blob, res.filename);
    } catch (err) {
      notify(`Error al comprimir el PDF: ${err.message}`, 'error');
    } finally {
      setProcessing(false);
      setProgress('');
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

  if (!file && !loadingFile) {
    return (
      <Dropzone
        tool={tool}
        onFilesSelected={(files) => loadFile(files[0])}
        onLoadSample={handleLoadSample}
        sampleLabel="Cargar PDF de ejemplo"
        loadingSample={loadingFile}
      />
    );
  }

  return (
    <div className="workspace-layout">
      <div className="workspace-canvas">
        <div className="canvas-toolbar">
          <div className="canvas-meta">
            <strong>{file?.name}</strong>
            {summary && <span className="mono-chip">{summary.pageCount} páginas</span>}
            {file && <span className="mono-chip">{formatBytes(file.size)}</span>}
          </div>
          <div className="canvas-toolbar-btns">
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              onClick={() => {
                setFile(null);
                setSummary(null);
              }}
            >
              Cambiar archivo
            </button>
          </div>
        </div>

        {loadingFile || !summary ? (
          <div className="loading-box">
            <Loader2 size={28} className="spin" />
            <span>Analizando documento...</span>
          </div>
        ) : (
          <div className="wm-preview-stage">
            <div className="thumb-card" style={{ maxWidth: 280, width: '100%' }}>
              <div className="thumb-preview-wrap">
                <img
                  src={summary.thumbnail}
                  alt={`Vista previa de ${file.name}`}
                  className="thumb-preview-img"
                />
                <span className="thumb-badge-index">{summary.pageCount} págs.</span>
              </div>
              <div className="thumb-info">
                <span className="thumb-title" title={file.name}>
                  {file.name}
                </span>
                <span className="thumb-meta">Peso actual: {formatBytes(file.size)}</span>
              </div>
            </div>
          </div>
        )}
      </div>

      <aside className="workspace-sidebar">
        <div className="sidebar-body">
          <h2 className="sidebar-title">Nivel de compresión</h2>

          <div className="level-list">
            {LEVELS.map((opt) => (
              <button
                key={opt.id}
                id={`compress-level-${opt.id}`}
                type="button"
                className={`level-card ${level === opt.id ? 'active' : ''}`}
                onClick={() => setLevel(opt.id)}
              >
                <div className="level-card-head">
                  <strong>{opt.title}</strong>
                  <span className="mono-chip">{opt.badge}</span>
                </div>
                <p>{opt.desc}</p>
              </button>
            ))}
          </div>

          {gsAvailable && (
            <div className="field-group">
              <span className="field-label">Motor de compresión</span>
              <div className="segmented">
                <button
                  type="button"
                  className={`segmented-btn ${useServerEngine ? 'active' : ''}`}
                  onClick={() => setEngineMode('auto')}
                >
                  Ghostscript Pro
                </button>
                <button
                  type="button"
                  className={`segmented-btn ${!useServerEngine ? 'active' : ''}`}
                  onClick={() => setEngineMode('local')}
                >
                  Solo navegador
                </button>
              </div>
            </div>
          )}

          <div className="info-box" style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontWeight: 600, color: 'var(--ink-primary)' }}>
              {useServerEngine ? <Server size={14} /> : <Cpu size={14} />}
              {useServerEngine ? 'Ghostscript activo (texto vectorial intacto)' : 'Modo local en navegador'}
            </div>
            <span>
              {useServerEngine
                ? 'Reduce imágenes incrustadas y fuentes sin perder la selección de texto.'
                : 'Procesamiento 100% local sin conexión al servidor.'}
            </span>
          </div>
        </div>

        <div className="sidebar-footer">
          <button
            id="run-compress-btn"
            type="button"
            className="btn btn-primary btn-lg btn-full"
            disabled={processing || !summary}
            onClick={handleCompress}
          >
            {processing ? (
              <>
                <Loader2 size={18} className="spin" />
                {progress ? `Optimizando ${progress}...` : 'Comprimiendo PDF...'}
              </>
            ) : (
              <>
                <Minimize2 size={18} />
                Comprimir PDF
              </>
            )}
          </button>
        </div>
      </aside>
    </div>
  );
}
