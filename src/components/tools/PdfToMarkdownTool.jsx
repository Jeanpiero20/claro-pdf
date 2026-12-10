import { useEffect, useState } from 'react';
import { Check, Copy, Download, FileCode, Loader2, Server } from 'lucide-react';
import Dropzone from '../Dropzone';
import { convertPdfToMarkdown } from '../../utils/apiClient';
import { createSamplePdf, formatBytes, triggerDownload } from '../../utils/pdfEngine';

export default function PdfToMarkdownTool({
  tool,
  backendStatus,
  initialFile,
  onConsumeInitial,
  notify,
}) {
  const [file, setFile] = useState(null);
  const [markdown, setMarkdown] = useState('');
  const [outFilename, setOutFilename] = useState('documento.md');
  const [loading, setLoading] = useState(false);
  const [copied, setCopied] = useState(false);

  const engineReady = Boolean(backendStatus?.online && backendStatus?.engines?.markdown);

  const runConvert = async (pdfFile) => {
    if (!pdfFile) return;
    setLoading(true);
    setFile(pdfFile);
    try {
      const data = await convertPdfToMarkdown(pdfFile);
      setMarkdown(data.markdown || '');
      setOutFilename(data.filename || 'documento.md');
    } catch (err) {
      notify(err.message || 'Error al convertir PDF a Markdown.', 'error');
      setFile(null);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (initialFile) {
      runConvert(initialFile);
      onConsumeInitial();
    }
  }, [initialFile]);

  const handleLoadSample = async () => {
    setLoading(true);
    try {
      const sample = await createSamplePdf(0);
      await runConvert(sample);
    } finally {
      setLoading(false);
    }
  };

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(markdown);
      setCopied(true);
      notify('Markdown copiado al portapapeles.');
      setTimeout(() => setCopied(false), 1800);
    } catch {
      notify('Usa el botón Descargar .MD para guardar el resultado.', 'error');
    }
  };

  const handleDownload = () => {
    const blob = new Blob([markdown], { type: 'text/markdown;charset=utf-8' });
    triggerDownload(blob, outFilename);
  };

  if (!file && !loading) {
    return (
      <Dropzone
        tool={tool}
        onFilesSelected={(files) => runConvert(files[0])}
        onLoadSample={engineReady ? handleLoadSample : undefined}
        sampleLabel="Cargar PDF de ejemplo"
        loadingSample={loading}
      />
    );
  }

  return (
    <div className="workspace-layout">
      <div className="workspace-canvas">
        <div className="canvas-toolbar">
          <div className="canvas-meta">
            <strong>{file?.name}</strong>
            {file && <span className="mono-chip">{formatBytes(file.size)}</span>}
            {markdown && <span className="mono-chip">{markdown.length} caracteres</span>}
          </div>
          <div className="canvas-toolbar-btns">
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              onClick={() => {
                setFile(null);
                setMarkdown('');
              }}
            >
              Cambiar archivo
            </button>
          </div>
        </div>

        {loading ? (
          <div className="loading-box">
            <Loader2 size={28} className="spin" />
            <span>Generando Markdown estructurado...</span>
          </div>
        ) : (
          <div className="text-page-card" id="markdown-output-card">
            <div className="text-page-header">
              <span>{outFilename}</span>
              <span className="mono-chip">Markdown (.md)</span>
            </div>
            <pre className="text-page-body" style={{ maxHeight: 540 }}>
              {markdown || '(No se encontró contenido textual en el PDF)'}
            </pre>
          </div>
        )}
      </div>

      <aside className="workspace-sidebar">
        <div className="sidebar-body">
          <h2 className="sidebar-title">PDF a Markdown</h2>
          <div className="info-box" style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontWeight: 600, color: 'var(--ink-primary)' }}>
              <Server size={15} />
              Motor: PyMuPDF4LLM
            </div>
            <span>
              Conserva títulos, listas y estructura en Markdown limpio, listo para documentación,
              Notion, GitHub o prompts de IA.
            </span>
          </div>
        </div>

        <div className="sidebar-footer">
          <button
            type="button"
            className="btn btn-secondary btn-full"
            disabled={!markdown.trim()}
            onClick={handleCopy}
          >
            {copied ? <Check size={16} /> : <Copy size={16} />}
            Copiar Markdown
          </button>
          <button
            id="download-md-btn"
            type="button"
            className="btn btn-primary btn-lg btn-full"
            disabled={!markdown.trim()}
            onClick={handleDownload}
          >
            <Download size={18} />
            Descargar archivo .MD
          </button>
        </div>
      </aside>
    </div>
  );
}
