import { useEffect, useState } from 'react';
import { Check, FileImage, Loader2 } from 'lucide-react';
import Dropzone from '../Dropzone';
import ResultView from '../ResultView';
import {
  createSamplePdf,
  formatBytes,
  pdfToImages,
  renderPdfPages,
  triggerDownload,
} from '../../utils/pdfEngine';

export default function PdfToImagesTool({
  tool,
  initialFile,
  onConsumeInitial,
  onChainToTool,
  notify,
}) {
  const [file, setFile] = useState(null);
  const [pages, setPages] = useState([]);
  const [selected, setSelected] = useState([]);
  const [format, setFormat] = useState('jpeg'); // 'jpeg' | 'png'
  const [scale, setScale] = useState(2); // 1.5 | 2 | 3
  const [loadingPages, setLoadingPages] = useState(false);
  const [processing, setProcessing] = useState(false);
  const [progress, setProgress] = useState('');
  const [result, setResult] = useState(null);

  const loadFile = async (pdfFile) => {
    if (!pdfFile) return;
    setLoadingPages(true);
    setFile(pdfFile);
    try {
      const rendered = await renderPdfPages(pdfFile);
      setPages(rendered);
      setSelected(rendered.map((p) => p.pageNumber));
    } catch (err) {
      notify(`No se pudo cargar el PDF: ${err.message}`, 'error');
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

  const togglePage = (pageNum) => {
    setSelected((prev) =>
      prev.includes(pageNum)
        ? prev.filter((p) => p !== pageNum)
        : [...prev, pageNum].sort((a, b) => a - b)
    );
  };

  const handleExport = async () => {
    if (!selected.length) {
      notify('Selecciona al menos una página para exportar.', 'error');
      return;
    }
    setProcessing(true);
    setProgress(`0 / ${selected.length}`);
    try {
      const res = await pdfToImages(
        file,
        { format, scale, selectedPages: selected },
        (done, total) => setProgress(`${done} / ${total}`)
      );
      setResult(res);
      triggerDownload(res.blob, res.filename);
    } catch (err) {
      notify(`Error al exportar imágenes: ${err.message}`, 'error');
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

  return (
    <div className="workspace-layout">
      <div className="workspace-canvas">
        <div className="canvas-toolbar">
          <div className="canvas-meta">
            <strong>{file?.name}</strong>
            <span className="mono-chip">
              {selected.length} / {pages.length} seleccionadas
            </span>
            {file && <span className="mono-chip">{formatBytes(file.size)}</span>}
          </div>
          <div className="canvas-toolbar-btns">
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={() => setSelected(pages.map((p) => p.pageNumber))}
            >
              Seleccionar todas
            </button>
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

        {loadingPages ? (
          <div className="loading-box">
            <Loader2 size={28} className="spin" />
            <span>Preparando páginas del documento...</span>
          </div>
        ) : (
          <div className="thumb-grid">
            {pages.map((p) => {
              const isSelected = selected.includes(p.pageNumber);
              return (
                <div
                  key={p.pageNumber}
                  className={`thumb-card selectable ${isSelected ? 'selected' : ''}`}
                  onClick={() => togglePage(p.pageNumber)}
                >
                  <div className="thumb-preview-wrap">
                    <img
                      src={p.thumbnail}
                      alt={`Página ${p.pageNumber}`}
                      className="thumb-preview-img"
                    />
                    <span className="thumb-badge-index">Pág. {p.pageNumber}</span>
                    <span className="thumb-check" aria-hidden="true">
                      <Check size={14} strokeWidth={3} />
                    </span>
                  </div>
                  <div className="thumb-info">
                    <span className="thumb-title">Página {p.pageNumber}</span>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      <aside className="workspace-sidebar">
        <div className="sidebar-body">
          <h2 className="sidebar-title">Exportar a imagen</h2>

          <div className="field-group">
            <span className="field-label">Formato de salida</span>
            <div className="segmented">
              <button
                type="button"
                className={`segmented-btn ${format === 'jpeg' ? 'active' : ''}`}
                onClick={() => setFormat('jpeg')}
              >
                JPG (Ligero)
              </button>
              <button
                type="button"
                className={`segmented-btn ${format === 'png' ? 'active' : ''}`}
                onClick={() => setFormat('png')}
              >
                PNG (Sin pérdida)
              </button>
            </div>
          </div>

          <div className="field-group">
            <span className="field-label">Resolución</span>
            <div className="segmented">
              <button
                type="button"
                className={`segmented-btn ${scale === 1.5 ? 'active' : ''}`}
                onClick={() => setScale(1.5)}
              >
                Estándar
              </button>
              <button
                type="button"
                className={`segmented-btn ${scale === 2 ? 'active' : ''}`}
                onClick={() => setScale(2)}
              >
                Alta (2×)
              </button>
              <button
                type="button"
                className={`segmented-btn ${scale === 3 ? 'active' : ''}`}
                onClick={() => setScale(3)}
              >
                Ultra (3×)
              </button>
            </div>
          </div>

          <div className="info-box">
            {selected.length <= 1
              ? 'Al exportar 1 página se descargará la imagen directamente.'
              : `Al exportar ${selected.length} páginas se empaquetarán en un archivo .zip listo para descomprimir.`}
          </div>
        </div>

        <div className="sidebar-footer">
          <button
            id="run-pdf2img-btn"
            type="button"
            className="btn btn-primary btn-lg btn-full"
            disabled={processing || selected.length === 0}
            onClick={handleExport}
          >
            {processing ? (
              <>
                <Loader2 size={18} className="spin" />
                Renderizando {progress}...
              </>
            ) : (
              <>
                <FileImage size={18} />
                Exportar {selected.length} {selected.length === 1 ? 'imagen' : 'imágenes'}
              </>
            )}
          </button>
        </div>
      </aside>
    </div>
  );
}
