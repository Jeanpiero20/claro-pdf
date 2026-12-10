import { useEffect, useMemo, useState } from 'react';
import { Check, Copy, Download, Loader2 } from 'lucide-react';
import Dropzone from '../Dropzone';
import {
  createSamplePdf,
  extractPdfText,
  formatBytes,
  stripExtension,
  triggerDownload,
} from '../../utils/pdfEngine';

export default function ExtractTextTool({
  tool,
  initialFile,
  onConsumeInitial,
  notify,
}) {
  const [file, setFile] = useState(null);
  const [pagesText, setPagesText] = useState([]);
  const [loading, setLoading] = useState(false);
  const [includeHeaders, setIncludeHeaders] = useState(true);
  const [copiedKey, setCopiedKey] = useState(null);

  const loadFile = async (pdfFile) => {
    if (!pdfFile) return;
    setLoading(true);
    setFile(pdfFile);
    try {
      const extracted = await extractPdfText(pdfFile);
      setPagesText(extracted);
    } catch (err) {
      notify(`No se pudo extraer el texto: ${err.message}`, 'error');
      setFile(null);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (initialFile) {
      loadFile(initialFile);
      onConsumeInitial();
    }
  }, [initialFile]);

  const handleLoadSample = async () => {
    setLoading(true);
    try {
      const sample = await createSamplePdf(0);
      await loadFile(sample);
    } finally {
      setLoading(false);
    }
  };

  const fullText = useMemo(() => {
    return pagesText
      .map((p) =>
        includeHeaders ? `--- Página ${p.pageNumber} ---\n${p.text}` : p.text
      )
      .join('\n\n');
  }, [pagesText, includeHeaders]);

  const wordCount = useMemo(() => {
    const trimmed = fullText.trim();
    return trimmed ? trimmed.split(/\s+/).length : 0;
  }, [fullText]);

  const copyText = async (text, key) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      notify('Texto copiado al portapapeles.');
      setTimeout(() => setCopiedKey(null), 1800);
    } catch {
      notify('No se pudo copiar automáticamente; usa el botón Descargar TXT.', 'error');
    }
  };

  const handleDownloadTxt = () => {
    const blob = new Blob([fullText], { type: 'text/plain;charset=utf-8' });
    triggerDownload(blob, `${stripExtension(file.name)}.txt`);
  };

  if (!file && !loading) {
    return (
      <Dropzone
        tool={tool}
        onFilesSelected={(files) => loadFile(files[0])}
        onLoadSample={handleLoadSample}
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
            <span className="mono-chip">{pagesText.length} páginas</span>
            <span className="mono-chip">{wordCount} palabras</span>
            {file && <span className="mono-chip">{formatBytes(file.size)}</span>}
          </div>
          <div className="canvas-toolbar-btns">
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              onClick={() => {
                setFile(null);
                setPagesText([]);
              }}
            >
              Cambiar archivo
            </button>
          </div>
        </div>

        {loading ? (
          <div className="loading-box">
            <Loader2 size={28} className="spin" />
            <span>Extrayendo texto del documento...</span>
          </div>
        ) : (
          <div className="text-extract-list" id="extracted-text-list">
            {pagesText.map((p) => (
              <div key={p.pageNumber} className="text-page-card">
                <div className="text-page-header">
                  <span>Página {p.pageNumber}</span>
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm"
                    style={{ padding: '4px 9px' }}
                    onClick={() => copyText(p.text, `p-${p.pageNumber}`)}
                  >
                    {copiedKey === `p-${p.pageNumber}` ? (
                      <>
                        <Check size={14} /> Copiado
                      </>
                    ) : (
                      <>
                        <Copy size={14} /> Copiar página
                      </>
                    )}
                  </button>
                </div>
                <pre className="text-page-body">
                  {p.text || '(Sin texto seleccionable en esta página)'}
                </pre>
              </div>
            ))}
          </div>
        )}
      </div>

      <aside className="workspace-sidebar">
        <div className="sidebar-body">
          <h2 className="sidebar-title">Texto extraído</h2>

          <div className="info-box">
            Se extrajeron <strong>{wordCount} palabras</strong> y{' '}
            <strong>{fullText.length} caracteres</strong> directamente en tu navegador.
          </div>

          <label className="checkbox-row">
            <input
              type="checkbox"
              checked={includeHeaders}
              onChange={(e) => setIncludeHeaders(e.target.checked)}
            />
            <span>Incluir separadores («--- Página N ---»)</span>
          </label>
        </div>

        <div className="sidebar-footer">
          <button
            id="copy-all-text-btn"
            type="button"
            className="btn btn-secondary btn-full"
            disabled={!fullText.trim()}
            onClick={() => copyText(fullText, 'all')}
          >
            {copiedKey === 'all' ? <Check size={16} /> : <Copy size={16} />}
            Copiar todo el texto
          </button>

          <button
            id="download-txt-btn"
            type="button"
            className="btn btn-primary btn-lg btn-full"
            disabled={!fullText.trim()}
            onClick={handleDownloadTxt}
          >
            <Download size={18} />
            Descargar archivo .TXT
          </button>
        </div>
      </aside>
    </div>
  );
}
