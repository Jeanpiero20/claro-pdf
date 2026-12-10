import { useEffect, useState } from 'react';
import { Check, Loader2, Scissors } from 'lucide-react';
import Dropzone from '../Dropzone';
import ResultView from '../ResultView';
import {
  createSamplePdf,
  formatBytes,
  formatPageRanges,
  parsePageRanges,
  renderPdfPages,
  splitPdf,
  triggerDownload,
} from '../../utils/pdfEngine';

export default function SplitTool({ tool, initialFile, onConsumeInitial, onChainToTool, notify }) {
  const [file, setFile] = useState(null);
  const [pages, setPages] = useState([]);
  const [loadingPages, setLoadingPages] = useState(false);
  const [mode, setMode] = useState('extract'); // 'extract' | 'chunks'
  const [selected, setSelected] = useState([]);
  const [rangeText, setRangeText] = useState('');
  const [extractAsSeparate, setExtractAsSeparate] = useState(false);
  const [chunkSize, setChunkSize] = useState(2);
  const [processing, setProcessing] = useState(false);
  const [result, setResult] = useState(null);

  const loadFile = async (pdfFile) => {
    if (!pdfFile) return;
    setLoadingPages(true);
    setFile(pdfFile);
    try {
      const rendered = await renderPdfPages(pdfFile);
      setPages(rendered);
      const all = rendered.map((p) => p.pageNumber);
      setSelected(all);
      setRangeText(formatPageRanges(all));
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

  const updateSelection = (nextPages) => {
    const sorted = [...new Set(nextPages)].sort((a, b) => a - b);
    setSelected(sorted);
    setRangeText(formatPageRanges(sorted));
  };

  const togglePage = (pageNum) => {
    if (selected.includes(pageNum)) {
      updateSelection(selected.filter((p) => p !== pageNum));
    } else {
      updateSelection([...selected, pageNum]);
    }
  };

  const handleRangeChange = (val) => {
    setRangeText(val);
    setSelected(parsePageRanges(val, pages.length));
  };

  const handleSplit = async () => {
    setProcessing(true);
    try {
      const res = await splitPdf(file, {
        mode,
        selectedPages: selected,
        extractAsSeparate,
        chunkSize,
      });
      setResult(res);
      triggerDownload(res.blob, res.filename);
    } catch (err) {
      notify(err.message || 'Error al dividir el PDF.', 'error');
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
        sampleLabel="Cargar PDF de ejemplo (4 págs.)"
        loadingSample={loadingPages}
      />
    );
  }

  const totalParts = Math.ceil(pages.length / Math.max(1, parseInt(chunkSize, 10) || 1));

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

        {loadingPages ? (
          <div className="loading-box">
            <Loader2 size={28} className="spin" />
            <span>Renderizando páginas del documento...</span>
          </div>
        ) : (
          <div className="thumb-grid">
            {pages.map((p) => {
              const isSelected = mode === 'extract' && selected.includes(p.pageNumber);
              const chunkNum =
                mode === 'chunks'
                  ? Math.ceil(p.pageNumber / Math.max(1, parseInt(chunkSize, 10) || 1))
                  : null;

              return (
                <div
                  key={p.pageNumber}
                  id={`split-page-${p.pageNumber}`}
                  className={`thumb-card ${mode === 'extract' ? 'selectable' : ''} ${
                    isSelected ? 'selected' : ''
                  }`}
                  onClick={() => mode === 'extract' && togglePage(p.pageNumber)}
                >
                  <div className="thumb-preview-wrap">
                    <img
                      src={p.thumbnail}
                      alt={`Página ${p.pageNumber}`}
                      className="thumb-preview-img"
                    />
                    <span className="thumb-badge-index">
                      {mode === 'chunks' ? `Parte ${chunkNum}` : `Pág. ${p.pageNumber}`}
                    </span>
                    {mode === 'extract' && (
                      <span className="thumb-check" aria-hidden="true">
                        <Check size={14} strokeWidth={3} />
                      </span>
                    )}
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
          <h2 className="sidebar-title">Opciones de división</h2>

          <div className="field-group">
            <span className="field-label">Modo</span>
            <div className="segmented">
              <button
                id="split-mode-extract"
                type="button"
                className={`segmented-btn ${mode === 'extract' ? 'active' : ''}`}
                onClick={() => setMode('extract')}
              >
                Extraer páginas
              </button>
              <button
                id="split-mode-chunks"
                type="button"
                className={`segmented-btn ${mode === 'chunks' ? 'active' : ''}`}
                onClick={() => setMode('chunks')}
              >
                Bloques fijos
              </button>
            </div>
          </div>

          {mode === 'extract' ? (
            <>
              <div className="field-group">
                <label className="field-label" htmlFor="split-range-input">
                  <span>Páginas a extraer</span>
                  <span className="field-helper">{selected.length} selec.</span>
                </label>
                <input
                  id="split-range-input"
                  type="text"
                  className="text-input"
                  placeholder="Ej: 1-2, 4"
                  value={rangeText}
                  onChange={(e) => handleRangeChange(e.target.value)}
                />
                <div className="quick-pills">
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    onClick={() => updateSelection(pages.map((p) => p.pageNumber))}
                  >
                    Todas
                  </button>
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    onClick={() => updateSelection([])}
                  >
                    Ninguna
                  </button>
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    onClick={() =>
                      updateSelection(
                        pages.filter((p) => p.pageNumber % 2 === 1).map((p) => p.pageNumber)
                      )
                    }
                  >
                    Impares
                  </button>
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    onClick={() =>
                      updateSelection(
                        pages.filter((p) => p.pageNumber % 2 === 0).map((p) => p.pageNumber)
                      )
                    }
                  >
                    Pares
                  </button>
                </div>
              </div>

              <label className="checkbox-row">
                <input
                  type="checkbox"
                  checked={extractAsSeparate}
                  onChange={(e) => setExtractAsSeparate(e.target.checked)}
                />
                <span>Guardar cada página como un PDF separado (ZIP)</span>
              </label>
            </>
          ) : (
            <div className="field-group">
              <label className="field-label" htmlFor="chunk-size-input">
                <span>Páginas por archivo</span>
              </label>
              <input
                id="chunk-size-input"
                type="number"
                min={1}
                max={Math.max(1, pages.length)}
                className="text-input"
                value={chunkSize}
                onChange={(e) => setChunkSize(Math.max(1, parseInt(e.target.value, 10) || 1))}
              />
              <div className="info-box">
                Se generará un archivo <strong>.zip</strong> con <strong>{totalParts}</strong>{' '}
                {totalParts === 1 ? 'documento PDF' : 'documentos PDF'}.
              </div>
            </div>
          )}
          <div className="info-box" style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            <span>¿Solo necesitas mover una página fuera de lugar sin dividir el archivo?</span>
            <button
              id="split-to-reorder-btn"
              type="button"
              className="btn btn-secondary btn-sm btn-full"
              onClick={() => onChainToTool('organizar-pdf', file)}
            >
              Abrir en Reordenar PDF
            </button>
          </div>
        </div>

        <div className="sidebar-footer">
          <button
            id="run-split-btn"
            type="button"
            className="btn btn-primary btn-lg btn-full"
            disabled={processing || (mode === 'extract' && selected.length === 0)}
            onClick={handleSplit}
          >
            {processing ? (
              <>
                <Loader2 size={18} className="spin" />
                Dividiendo PDF...
              </>
            ) : (
              <>
                <Scissors size={18} />
                {mode === 'extract'
                  ? `Extraer ${selected.length} ${selected.length === 1 ? 'página' : 'páginas'}`
                  : `Dividir en ${totalParts} partes`}
              </>
            )}
          </button>
        </div>
      </aside>
    </div>
  );
}
