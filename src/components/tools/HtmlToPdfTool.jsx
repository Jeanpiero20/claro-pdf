import { useRef, useState } from 'react';
import { Code2, Loader2, Server, Sparkles, Upload } from 'lucide-react';
import ResultView from '../ResultView';
import { convertHtmlToPdf } from '../../utils/apiClient';
import { triggerDownload } from '../../utils/pdfEngine';

const SAMPLE_HTML = `<!doctype html>
<html lang="es">
<head>
  <meta charset="utf-8" />
  <style>
    body { font-family: Arial, sans-serif; color: #18181b; margin: 36px; line-height: 1.6; }
    h1 { color: #e5322d; border-bottom: 2px solid #e4e2dc; padding-bottom: 10px; }
    table { width: 100%; border-collapse: collapse; margin-top: 20px; }
    th, td { border: 1px solid #d4d1c8; padding: 10px; text-align: left; }
    th { background: #f7f6f3; }
  </style>
</head>
<body>
  <h1>Informe HTML convertido a PDF</h1>
  <p>Este documento se generó directamente desde código HTML limpio usando <strong>ClaroPDF</strong>, 100% libre y sin marcas de agua.</p>
  <table>
    <thead>
      <tr><th>Sección</th><th>Estado</th><th>Notas</th></tr>
    </thead>
    <tbody>
      <tr><td>Encabezados y estilos CSS</td><td>Listo</td><td>Tipografía y colores preservados</td></tr>
      <tr><td>Tablas HTML</td><td>Listo</td><td>Bordes y relleno adaptados a página</td></tr>
    </tbody>
  </table>
</body>
</html>`;

export default function HtmlToPdfTool({ tool, backendStatus, onChainToTool, notify }) {
  const [htmlContent, setHtmlContent] = useState(SAMPLE_HTML);
  const [title, setTitle] = useState('pagina-web');
  const [processing, setProcessing] = useState(false);
  const [result, setResult] = useState(null);
  const fileRef = useRef(null);

  const engineReady = Boolean(backendStatus?.online && backendStatus?.engines?.libreoffice);

  const handleUploadHtml = async (fileObj) => {
    if (!fileObj) return;
    const text = await fileObj.text();
    setHtmlContent(text);
    setTitle(fileObj.name.replace(/\.[^/.]+$/, ''));
  };

  const handleConvert = async () => {
    if (!htmlContent.trim()) {
      notify('Escribe o pega código HTML primero.', 'error');
      return;
    }
    setProcessing(true);
    try {
      const res = await convertHtmlToPdf({ htmlContent, title });
      setResult(res);
      triggerDownload(res.blob, res.filename);
    } catch (err) {
      notify(err.message || 'Error al convertir HTML a PDF.', 'error');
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
            <strong>Editor HTML + Vista previa</strong>
            <span className="mono-chip">{htmlContent.length} caracteres</span>
          </div>
          <div className="canvas-toolbar-btns">
            <input
              ref={fileRef}
              type="file"
              accept=".html,.htm,text/html"
              style={{ display: 'none' }}
              onChange={(e) => {
                handleUploadHtml(e.target.files?.[0]);
                e.target.value = '';
              }}
            />
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={() => fileRef.current?.click()}
            >
              <Upload size={14} />
              Subir archivo .html
            </button>
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              onClick={() => setHtmlContent(SAMPLE_HTML)}
            >
              <Sparkles size={14} />
              Restaurar plantilla
            </button>
          </div>
        </div>

        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(300px, 1fr))', gap: 16 }}>
          <div className="text-page-card">
            <div className="text-page-header">Código HTML</div>
            <textarea
              id="html-code-textarea"
              value={htmlContent}
              onChange={(e) => setHtmlContent(e.target.value)}
              style={{
                width: '100%',
                minHeight: 420,
                border: 'none',
                padding: 14,
                fontFamily: 'var(--font-mono)',
                fontSize: 12.5,
                background: 'var(--bg-surface)',
                color: 'var(--ink-primary)',
                resize: 'vertical',
                outline: 'none',
              }}
            />
          </div>

          <div className="text-page-card">
            <div className="text-page-header">Vista previa</div>
            <iframe
              title="Vista previa HTML"
              srcDoc={htmlContent}
              sandbox=""
              style={{ width: '100%', minHeight: 420, border: 'none', background: '#ffffff' }}
            />
          </div>
        </div>
      </div>

      <aside className="workspace-sidebar">
        <div className="sidebar-body">
          <h2 className="sidebar-title">HTML a PDF</h2>

          <div className="field-group">
            <label className="field-label" htmlFor="html-filename-input">
              Nombre del PDF resultante
            </label>
            <input
              id="html-filename-input"
              type="text"
              className="text-input"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
            />
          </div>

          <div className="info-box" style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontWeight: 600, color: 'var(--ink-primary)' }}>
              <Server size={15} />
              Motor: LibreOffice HTML Renderer
            </div>
            <span>Pega código HTML con estilos CSS o sube cualquier archivo `.html` para generar un PDF limpio.</span>
          </div>
        </div>

        <div className="sidebar-footer">
          <button
            id="run-html2pdf-btn"
            type="button"
            className="btn btn-primary btn-lg btn-full"
            disabled={processing || !engineReady || !htmlContent.trim()}
            onClick={handleConvert}
          >
            {processing ? (
              <>
                <Loader2 size={18} className="spin" />
                Generando PDF...
              </>
            ) : (
              <>
                <Code2 size={18} />
                Convertir HTML a PDF
              </>
            )}
          </button>
        </div>
      </aside>
    </div>
  );
}
