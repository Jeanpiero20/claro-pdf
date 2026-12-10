import { useState } from 'react';
import { FileSpreadsheet, FileText, Loader2, Presentation, Server } from 'lucide-react';
import Dropzone from '../Dropzone';
import ResultView from '../ResultView';
import { convertOfficeToPdf, fetchSampleOfficeFile } from '../../utils/apiClient';
import { formatBytes, triggerDownload } from '../../utils/pdfEngine';

function getOfficeMeta(toolId, filename = '') {
  const lower = filename.toLowerCase();
  if (toolId === 'excel-a-pdf' || lower.endsWith('.xlsx') || lower.endsWith('.xls') || lower.endsWith('.ods')) {
    return {
      kind: 'xlsx',
      label: 'Hoja de cálculo Excel',
      sampleLabel: 'Cargar Excel (.xlsx) de ejemplo',
      color: '#15803d',
      bg: '#edf9f1',
      Icon: FileSpreadsheet,
    };
  }
  if (toolId === 'ppt-a-pdf' || lower.endsWith('.pptx') || lower.endsWith('.ppt') || lower.endsWith('.odp')) {
    return {
      kind: 'pptx',
      label: 'Presentación PowerPoint',
      sampleLabel: 'Cargar PowerPoint (.pptx) de ejemplo',
      color: '#d97706',
      bg: '#fef7ea',
      Icon: Presentation,
    };
  }
  return {
    kind: 'docx',
    label: 'Documento Word',
    sampleLabel: 'Cargar Word (.docx) de ejemplo',
    color: '#2563eb',
    bg: '#eff5ff',
    Icon: FileText,
  };
}

export default function OfficeToPdfTool({ tool, backendStatus, onChainToTool, notify }) {
  const [file, setFile] = useState(null);
  const [loadingSample, setLoadingSample] = useState(false);
  const [processing, setProcessing] = useState(false);
  const [result, setResult] = useState(null);

  const engineReady = Boolean(backendStatus?.online && backendStatus?.engines?.libreoffice);
  const meta = getOfficeMeta(tool.id, file?.name || '');
  const BadgeIcon = meta.Icon;

  const handleLoadSample = async () => {
    setLoadingSample(true);
    try {
      const sample = await fetchSampleOfficeFile(meta.kind);
      setFile(sample);
    } catch (err) {
      notify(err.message, 'error');
    } finally {
      setLoadingSample(false);
    }
  };

  const handleConvert = async () => {
    if (!file) return;
    setProcessing(true);
    try {
      const res = await convertOfficeToPdf(file);
      setResult(res);
      triggerDownload(res.blob, res.filename);
    } catch (err) {
      notify(err.message || 'Error al convertir el archivo a PDF.', 'error');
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
        }}
        onChainToTool={onChainToTool}
      />
    );
  }

  if (!file) {
    return (
      <Dropzone
        tool={tool}
        onFilesSelected={(files) => setFile(files[0])}
        onLoadSample={engineReady ? handleLoadSample : undefined}
        sampleLabel={meta.sampleLabel}
        loadingSample={loadingSample}
      />
    );
  }

  return (
    <div className="workspace-layout">
      <div className="workspace-canvas">
        <div className="canvas-toolbar">
          <div className="canvas-meta">
            <strong>{file.name}</strong>
            <span className="mono-chip">{formatBytes(file.size)}</span>
          </div>
          <div className="canvas-toolbar-btns">
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => setFile(null)}>
              Cambiar archivo
            </button>
          </div>
        </div>

        <div className="wm-preview-stage" style={{ paddingTop: 24 }}>
          <div className="thumb-card" style={{ maxWidth: 340, width: '100%', padding: 24 }}>
            <div
              style={{
                width: 64,
                height: 64,
                borderRadius: 16,
                background: meta.bg,
                color: meta.color,
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                margin: '0 auto 12px',
              }}
            >
              <BadgeIcon size={32} />
            </div>
            <div className="thumb-info" style={{ textAlign: 'center', gap: 6 }}>
              <span className="thumb-title" style={{ fontSize: 15 }} title={file.name}>
                {file.name}
              </span>
              <span className="thumb-meta">
                {meta.label} · {formatBytes(file.size)}
              </span>
            </div>
          </div>
        </div>
      </div>

      <aside className="workspace-sidebar">
        <div className="sidebar-body">
          <h2 className="sidebar-title">{tool.title}</h2>
          <div className="info-box" style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontWeight: 600, color: 'var(--ink-primary)' }}>
              <Server size={15} />
              Motor: LibreOffice Headless
            </div>
            <span>
              Conserva tablas, fuentes y formato original. Los archivos temporales se eliminan
              automáticamente al terminar la conversión.
            </span>
          </div>

          {!engineReady && (
            <div
              className="info-box"
              style={{ borderColor: '#fecaca', background: '#fef2f2', color: '#991b1b' }}
            >
              {backendStatus?.online
                ? 'LibreOffice no está instalado o configurado en este servidor (CLAROPDF_SOFFICE_BIN).'
                : 'El servidor Laravel de conversión no responde en este momento.'}
            </div>
          )}
        </div>

        <div className="sidebar-footer">
          <button
            id={`run-${tool.id}-btn`}
            type="button"
            className="btn btn-primary btn-lg btn-full"
            disabled={processing || !engineReady}
            onClick={handleConvert}
          >
            {processing ? (
              <>
                <Loader2 size={18} className="spin" />
                Convirtiendo a PDF...
              </>
            ) : (
              <>
                <BadgeIcon size={18} />
                Convertir a PDF
              </>
            )}
          </button>
        </div>
      </aside>
    </div>
  );
}
