import { useEffect, useState } from 'react';
import { Eye, EyeOff, KeyRound, Loader2, Lock, Server, Unlock } from 'lucide-react';
import Dropzone from '../Dropzone';
import ResultView from '../ResultView';
import { protectPdfServer, unlockPdfServer } from '../../utils/apiClient';
import {
  createSamplePdf,
  formatBytes,
  inspectPdfSummary,
  triggerDownload,
} from '../../utils/pdfEngine';

export default function SecurityTool({
  tool,
  backendStatus,
  initialFile,
  onConsumeInitial,
  onChainToTool,
  notify,
}) {
  const [file, setFile] = useState(null);
  const [summary, setSummary] = useState(null);
  const [mode, setMode] = useState(tool.id === 'desbloquear-pdf' ? 'unlock' : 'protect');
  const [password, setPassword] = useState('');

  useEffect(() => {
    setMode(tool.id === 'desbloquear-pdf' ? 'unlock' : 'protect');
  }, [tool.id]);
  const [showPw, setShowPw] = useState(false);
  const [allowPrint, setAllowPrint] = useState(true);
  const [loadingFile, setLoadingFile] = useState(false);
  const [processing, setProcessing] = useState(false);
  const [result, setResult] = useState(null);

  const engineReady = Boolean(backendStatus?.online && backendStatus?.engines?.qpdf);

  const loadFile = async (pdfFile) => {
    if (!pdfFile) return;
    setLoadingFile(true);
    setFile(pdfFile);
    setSummary(null);
    try {
      const info = await inspectPdfSummary(pdfFile);
      setSummary(info);
    } catch {
      // Encrypted PDFs cannot be previewed without password — switch to unlock mode automatically
      setSummary({ locked: true });
      setMode('unlock');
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

  const handleRun = async () => {
    if (!file) return;
    if (mode === 'protect' && password.trim().length < 3) {
      notify('Escribe una contraseña de al menos 3 caracteres.', 'error');
      return;
    }

    setProcessing(true);
    try {
      const res =
        mode === 'protect'
          ? await protectPdfServer(file, { password, allowPrint })
          : await unlockPdfServer(file, password);
      setResult(res);
      triggerDownload(res.blob, res.filename);
    } catch (err) {
      notify(err.message || 'No se pudo procesar la seguridad del PDF.', 'error');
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
          setPassword('');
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
            {summary?.pageCount && <span className="mono-chip">{summary.pageCount} páginas</span>}
            {summary?.locked && <span className="mono-chip">PDF cifrado</span>}
            {file && <span className="mono-chip">{formatBytes(file.size)}</span>}
          </div>
          <div className="canvas-toolbar-btns">
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              onClick={() => {
                setFile(null);
                setSummary(null);
                setPassword('');
              }}
            >
              Cambiar archivo
            </button>
          </div>
        </div>

        {loadingFile ? (
          <div className="loading-box">
            <Loader2 size={28} className="spin" />
            <span>Inspeccionando documento...</span>
          </div>
        ) : (
          <div className="wm-preview-stage" style={{ paddingTop: 18 }}>
            <div className="thumb-card" style={{ maxWidth: 280, width: '100%' }}>
              {summary?.thumbnail ? (
                <div className="thumb-preview-wrap">
                  <img
                    src={summary.thumbnail}
                    alt={`Vista previa de ${file.name}`}
                    className="thumb-preview-img"
                  />
                  <span className="thumb-badge-index">{summary.pageCount} págs.</span>
                </div>
              ) : (
                <div
                  className="thumb-preview-wrap"
                  style={{ flexDirection: 'column', gap: 10, color: 'var(--ink-secondary)' }}
                >
                  <Lock size={38} />
                  <span style={{ fontSize: 13, fontWeight: 600 }}>Protegido con clave</span>
                </div>
              )}
              <div className="thumb-info">
                <span className="thumb-title" title={file.name}>
                  {file.name}
                </span>
                <span className="thumb-meta">
                  {summary?.locked ? 'Requiere contraseña para abrir' : formatBytes(file.size)}
                </span>
              </div>
            </div>
          </div>
        )}
      </div>

      <aside className="workspace-sidebar">
        <div className="sidebar-body">
          <h2 className="sidebar-title">Seguridad PDF (AES-256)</h2>

          <div className="segmented">
            <button
              id="sec-mode-protect"
              type="button"
              className={`segmented-btn ${mode === 'protect' ? 'active' : ''}`}
              onClick={() => setMode('protect')}
            >
              Proteger PDF
            </button>
            <button
              id="sec-mode-unlock"
              type="button"
              className={`segmented-btn ${mode === 'unlock' ? 'active' : ''}`}
              onClick={() => setMode('unlock')}
            >
              Desbloquear
            </button>
          </div>

          <div className="field-group">
            <label className="field-label" htmlFor="sec-password-input">
              {mode === 'protect' ? 'Nueva contraseña' : 'Contraseña actual del PDF'}
            </label>
            <div style={{ position: 'relative' }}>
              <input
                id="sec-password-input"
                type={showPw ? 'text' : 'password'}
                className="text-input"
                style={{ paddingRight: 40 }}
                placeholder={mode === 'protect' ? 'Mínimo 3 caracteres' : 'Introduce la clave'}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
              />
              <button
                type="button"
                aria-label="Mostrar u ocultar contraseña"
                onClick={() => setShowPw((s) => !s)}
                style={{
                  position: 'absolute',
                  right: 8,
                  top: '50%',
                  transform: 'translateY(-50%)',
                  border: 'none',
                  background: 'transparent',
                  color: 'var(--ink-muted)',
                  display: 'inline-flex',
                  padding: 4,
                }}
              >
                {showPw ? <EyeOff size={16} /> : <Eye size={16} />}
              </button>
            </div>
          </div>

          {mode === 'protect' && (
            <label className="checkbox-row">
              <input
                type="checkbox"
                checked={allowPrint}
                onChange={(e) => setAllowPrint(e.target.checked)}
              />
              <span>Permitir imprimir el documento protegido</span>
            </label>
          )}

          <div className="info-box" style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontWeight: 600, color: 'var(--ink-primary)' }}>
              <Server size={15} />
              Motor: qpdf AES-256
            </div>
            <span>
              {mode === 'protect'
                ? 'Cifra tu PDF con estándar AES-256. Ni la contraseña ni el archivo se almacenan en el servidor.'
                : 'Elimina la contraseña de un PDF propio para poder abrirlo o combinarlo sin volver a ingresarla.'}
            </span>
          </div>

          {!engineReady && (
            <div
              className="info-box"
              style={{ borderColor: '#fecaca', background: '#fef2f2', color: '#991b1b' }}
            >
              {backendStatus?.online
                ? 'qpdf no está instalado o configurado en este servidor (CLAROPDF_QPDF_BIN).'
                : 'El servidor Laravel de seguridad no responde en este momento.'}
            </div>
          )}
        </div>

        <div className="sidebar-footer">
          <button
            id="run-security-btn"
            type="button"
            className="btn btn-primary btn-lg btn-full"
            disabled={processing || !engineReady || (mode === 'protect' && password.trim().length < 3)}
            onClick={handleRun}
          >
            {processing ? (
              <>
                <Loader2 size={18} className="spin" />
                {mode === 'protect' ? 'Cifrando PDF...' : 'Desbloqueando PDF...'}
              </>
            ) : mode === 'protect' ? (
              <>
                <Lock size={18} />
                Proteger PDF con clave
              </>
            ) : (
              <>
                <Unlock size={18} />
                Desbloquear PDF
              </>
            )}
          </button>
        </div>
      </aside>
    </div>
  );
}
