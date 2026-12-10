import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  Eraser,
  Eye,
  Highlighter,
  Loader2,
  MousePointerClick,
  PenLine,
  Plus,
  Replace,
  RotateCcw,
  Server,
  Trash2,
  Type,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import Dropzone from '../Dropzone';
import ResultView from '../ResultView';
import { editPdfServer } from '../../utils/apiClient';
import {
  createSamplePdf,
  extractEditableTextBlocks,
  formatBytes,
  saveEditedPdf,
  triggerDownload,
} from '../../utils/pdfEngine';

const COLORS = [
  { hex: '#000000', label: 'Negro puro' },
  { hex: '#18181b', label: 'Gris oscuro' },
  { hex: '#e5322d', label: 'Rojo' },
  { hex: '#2563eb', label: 'Azul' },
  { hex: '#15803d', label: 'Verde' },
];

const BASE_STAGE_WIDTH = 720;

export default function EditPdfTool({
  tool,
  backendStatus,
  initialFile,
  onConsumeInitial,
  onChainToTool,
  notify,
}) {
  const [file, setFile] = useState(null);
  const [pages, setPages] = useState([]);
  const [pageIndex, setPageIndex] = useState(0);
  const [loading, setLoading] = useState(false);

  // Modes: 'edit-text' (type directly on PDF) | 'insert' (add new text/highlight) | 'replace' (Find & Replace all)
  const [mode, setMode] = useState('edit-text');

  // Edits to existing PDF text keyed by block.id
  const [editsById, setEditsById] = useState({});
  const [selectedBlockId, setSelectedBlockId] = useState(null);
  const [editingBlockId, setEditingBlockId] = useState(null);

  // Canvas comfort controls
  const [zoom, setZoom] = useState(1);
  const [showGuides, setShowGuides] = useState(false);
  const [frameWidth, setFrameWidth] = useState(BASE_STAGE_WIDTH);

  // Find & Replace state
  const [findQuery, setFindQuery] = useState('');
  const [replaceValue, setReplaceValue] = useState('');

  // New annotations state
  const [annType, setAnnType] = useState('text'); // 'text' | 'highlight' | 'whiteout'
  const [newText, setNewText] = useState('Aprobado · Revisado');
  const [newFontSize, setNewFontSize] = useState(15);
  const [newColorHex, setNewColorHex] = useState('#e5322d');
  const [annotations, setAnnotations] = useState([]);

  const [processing, setProcessing] = useState(false);
  const [result, setResult] = useState(null);
  const frameRef = useRef(null);
  const inlineInputRef = useRef(null);
  const pendingCaretRef = useRef(null);

  const loadFile = async (pdfFile) => {
    if (!pdfFile) return;
    setLoading(true);
    setFile(pdfFile);
    setEditsById({});
    setSelectedBlockId(null);
    setEditingBlockId(null);
    setAnnotations([]);
    try {
      const parsedPages = await extractEditableTextBlocks(pdfFile, { targetWidth: 1080 });
      setPages(parsedPages);
      setPageIndex(0);
      const totalBlocks = parsedPages.reduce((s, p) => s + p.blocks.length, 0);
      if (totalBlocks === 0) {
        notify(
          'Este PDF parece escaneado (sin texto seleccionable). Puedes usar OCR PDF primero o añadir texto encima.',
          'info'
        );
      }
    } catch (err) {
      notify(`No se pudo cargar el PDF: ${err.message}`, 'error');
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

  // Track exact rendered width of the PDF frame for 1:1 inline typography scaling
  useEffect(() => {
    const el = frameRef.current;
    if (!el) return;
    const sync = () => {
      const w = el.getBoundingClientRect().width;
      if (w > 100) setFrameWidth(w);
    };
    sync();
    if (typeof ResizeObserver === 'undefined') return;
    const obs = new ResizeObserver(sync);
    obs.observe(el);
    return () => obs.disconnect();
  }, [pages, pageIndex, zoom]);

  // Auto-focus inline input right where the user clicked on the PDF
  useEffect(() => {
    if (!editingBlockId || !inlineInputRef.current) return;
    const input = inlineInputRef.current;
    input.focus();
    const caret = pendingCaretRef.current;
    if (typeof caret === 'number') {
      const clamped = Math.max(0, Math.min(input.value.length, caret));
      input.setSelectionRange(clamped, clamped);
      pendingCaretRef.current = null;
    }
  }, [editingBlockId]);

  const handleLoadSample = async () => {
    setLoading(true);
    try {
      const sample = await createSamplePdf(0);
      await loadFile(sample);
    } finally {
      setLoading(false);
    }
  };

  const allBlocksMap = useMemo(() => {
    const map = {};
    for (const p of pages) {
      for (const b of p.blocks) map[b.id] = b;
    }
    return map;
  }, [pages]);

  const selectedBlock = selectedBlockId ? allBlocksMap[selectedBlockId] : null;
  const selectedEdit = selectedBlock ? editsById[selectedBlock.id] || selectedBlock : null;

  const updateBlockEdit = (block, patch) => {
    if (!block) return;
    setEditsById((prev) => {
      const base = prev[block.id] || {
        ...block,
        newFontSize: block.fontSize,
      };
      const updated = { ...base, ...patch };
      // If reverted exactly back to original, remove from dirty map
      if (
        !updated.deleted &&
        updated.text === block.originalText &&
        updated.colorHex === (block.originalColorHex || '#000000') &&
        Math.abs((updated.newFontSize ?? block.fontSize) - block.fontSize) < 0.05 &&
        Boolean(updated.isBold) === Boolean(block.isBold) &&
        Boolean(updated.isItalic) === Boolean(block.isItalic) &&
        Boolean(updated.isJustified) === Boolean(block.isJustified)
      ) {
        const copy = { ...prev };
        delete copy[block.id];
        return copy;
      }
      return { ...prev, [block.id]: updated };
    });
  };

  const updateSelectedEdit = (patch) => updateBlockEdit(selectedBlock, patch);

  const startInlineEdit = (block, caretPos = null) => {
    setMode('edit-text');
    setSelectedBlockId(block.id);
    pendingCaretRef.current = caretPos;
    setEditingBlockId(block.id);
  };

  const handleFindAndReplaceAll = () => {
    const q = findQuery.trim();
    if (!q) {
      notify('Escribe el texto que quieres buscar en el PDF.', 'error');
      return;
    }
    const regex = new RegExp(q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi');
    let count = 0;
    const next = { ...editsById };

    for (const p of pages) {
      for (const b of p.blocks) {
        const current = next[b.id] || { ...b, newFontSize: b.fontSize };
        if (current.deleted) continue;
        if (regex.test(current.text)) {
          regex.lastIndex = 0;
          const replaced = current.text.replace(regex, replaceValue);
          next[b.id] = {
            ...current,
            text: replaced,
            deleted: replaced.trim() === '',
          };
          count++;
        }
      }
    }

    if (count > 0) {
      setEditsById(next);
      notify(`Se reemplazó «${q}» en ${count} ${count === 1 ? 'bloque de texto' : 'bloques de texto'}.`);
    } else {
      notify(`No se encontró «${q}» en el texto del PDF.`, 'error');
    }
  };

  const addAnnotationAt = (x, y) => {
    const pageNumber = pageIndex + 1;
    if (annType === 'text') {
      if (!newText.trim()) {
        notify('Escribe un texto antes de colocarlo.', 'error');
        return;
      }
      setAnnotations((prev) => [
        ...prev,
        {
          id: `${Date.now()}-${Math.random()}`,
          pageNumber,
          type: 'text',
          x,
          y,
          text: newText.trim(),
          fontSize: newFontSize,
          colorHex: newColorHex,
        },
      ]);
    } else {
      setAnnotations((prev) => [
        ...prev,
        {
          id: `${Date.now()}-${Math.random()}`,
          pageNumber,
          type: annType,
          x: Math.max(0, x - 0.13),
          y: Math.max(0, y - 0.02),
          w: 0.26,
          h: 0.045,
          colorHex: annType === 'whiteout' ? '#ffffff' : '#facc15',
        },
      ]);
    }
  };

  const handlePageClick = (e) => {
    if (mode !== 'insert' || !frameRef.current) return;
    const rect = frameRef.current.getBoundingClientRect();
    const x = Math.min(0.92, Math.max(0.02, (e.clientX - rect.left) / rect.width));
    const y = Math.min(0.94, Math.max(0.02, (e.clientY - rect.top) / rect.height));
    addAnnotationAt(x, y);
  };

  const textEditsList = Object.values(editsById);
  const totalChanges = textEditsList.length + annotations.length;
  const nativeProReady = Boolean(
    backendStatus?.online && (backendStatus?.engines?.pymupdf || backendStatus?.engines?.excel)
  );

  const handleSave = async () => {
    setProcessing(true);
    try {
      let res;
      if (nativeProReady) {
        try {
          res = await editPdfServer(file, {
            textEdits: textEditsList,
            annotations,
          });
        } catch {
          res = await saveEditedPdf(file, {
            textEdits: textEditsList,
            annotations,
          });
        }
      } else {
        res = await saveEditedPdf(file, {
          textEdits: textEditsList,
          annotations,
        });
      }
      setResult(res);
      triggerDownload(res.blob, res.filename);
    } catch (err) {
      notify(err.message || 'Error al guardar el PDF editado.', 'error');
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
          setEditsById({});
          setAnnotations([]);
          setSelectedBlockId(null);
        }}
        onChainToTool={onChainToTool}
      />
    );
  }

  if (!file && !loading) {
    return (
      <Dropzone
        tool={tool}
        onFilesSelected={(files) => loadFile(files[0])}
        onLoadSample={handleLoadSample}
        sampleLabel="Cargar PDF de ejemplo para editar texto"
        loadingSample={loading}
      />
    );
  }

  const currentPage = pages[pageIndex];
  const currentPageNum = pageIndex + 1;
  const pageAnns = annotations.filter((a) => a.pageNumber === currentPageNum);

  return (
    <div className="workspace-layout">
      <div className="workspace-canvas">
        <div className="canvas-toolbar">
          <div className="canvas-meta">
            <strong>{file?.name}</strong>
            <span className="mono-chip">
              {totalChanges} {totalChanges === 1 ? 'cambio' : 'cambios'}
            </span>
            {currentPage && (
              <span className="mono-chip">{currentPage.blocks.length} textos detectados</span>
            )}
            {file && <span className="mono-chip">{formatBytes(file.size)}</span>}
          </div>
          <div className="canvas-toolbar-btns">
            {mode === 'edit-text' && currentPage && (
              <>
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  title="Alejar"
                  disabled={zoom <= 0.85}
                  onClick={() => setZoom((z) => Math.max(0.85, Math.round((z - 0.15) * 100) / 100))}
                >
                  <ZoomOut size={14} />
                </button>
                <span className="mono-chip" style={{ minWidth: 46, textAlign: 'center' }}>
                  {Math.round(zoom * 100)}%
                </span>
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  title="Acercar"
                  disabled={zoom >= 1.6}
                  onClick={() => setZoom((z) => Math.min(1.6, Math.round((z + 0.15) * 100) / 100))}
                >
                  <ZoomIn size={14} />
                </button>
                <button
                  type="button"
                  className={`btn btn-sm ${showGuides ? 'btn-primary' : 'btn-secondary'}`}
                  title="Mostrar u ocultar recuadros guía de textos detectados"
                  onClick={() => setShowGuides((v) => !v)}
                >
                  <Eye size={14} /> Guías
                </button>
              </>
            )}
            {mode === 'insert' && (
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={() => addAnnotationAt(0.12, 0.14)}
              >
                <Plus size={14} /> Insertar rápido
              </button>
            )}
            {totalChanges > 0 && (
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={() => {
                  setEditsById({});
                  setAnnotations([]);
                  setSelectedBlockId(null);
                  setEditingBlockId(null);
                }}
              >
                <RotateCcw size={14} /> Deshacer todo
              </button>
            )}
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              onClick={() => {
                setFile(null);
                setPages([]);
                setEditingBlockId(null);
                setSelectedBlockId(null);
              }}
            >
              Cambiar archivo
            </button>
          </div>
        </div>

        {loading || !currentPage ? (
          <div className="loading-box">
            <Loader2 size={28} className="spin" />
            <span>Detectando textos editables del PDF...</span>
          </div>
        ) : (
          <div className="wm-preview-stage">
            <div className="pdf-editor-scroll">
              <div
                ref={frameRef}
                id="edit-page-preview"
                className="pdf-editor-frame"
                style={{
                  width: `${Math.round(BASE_STAGE_WIDTH * zoom)}px`,
                  maxWidth: zoom <= 1 ? '100%' : 'none',
                  cursor: mode === 'insert' ? 'crosshair' : 'default',
                }}
                onClick={(e) => {
                  if (mode === 'insert') {
                    handlePageClick(e);
                  } else {
                    setEditingBlockId(null);
                  }
                }}
              >
                <img src={currentPage.thumbnail} alt={`Página ${currentPageNum}`} />

                {/* Direct-on-PDF inline editable text layer */}
                {currentPage.blocks.map((block, bIdx) => {
                  const edited = editsById[block.id];
                  const isEditing = editingBlockId === block.id && mode === 'edit-text';
                  const isModified = Boolean(edited);
                  const currentValue = edited ? (edited.deleted ? '' : edited.text) : block.originalText;
                  const fontScale = frameWidth / currentPage.width;
                  const activeFontSizePx = Math.max(
                    6,
                    (edited?.newFontSize ?? block.fontSize) * fontScale
                  );
                  const cssFontFamily =
                    block.fontFamily === 'serif'
                      ? '"Times New Roman", Times, serif'
                      : block.fontFamily === 'mono'
                        ? '"Courier New", Courier, monospace'
                        : 'Arial, Helvetica, sans-serif';

                  if (isEditing) {
                    const charWidthRatio = Math.max(
                      1,
                      (currentValue.length + 2) / Math.max(1, block.originalText.length)
                    );
                    const maxAllowedWidthPct =
                      block.maxRightVp != null
                        ? Math.max(block.width * 100, ((block.maxRightVp - block.vpX) / currentPage.width) * 100)
                        : (1 - block.left) * 100;
                    const inputWidthPct = Math.min(
                      Math.max(block.width * 100 * charWidthRatio, block.width * 100 + 2),
                      Math.max(block.width * 100 + 4, Math.min((1 - block.left) * 100, maxAllowedWidthPct + 6))
                    );

                    return (
                      <input
                        key={block.id}
                        ref={inlineInputRef}
                        id={`pdf-text-input-${bIdx}`}
                        type="text"
                        className="pdf-inline-input"
                        value={currentValue}
                        onClick={(e) => e.stopPropagation()}
                        onChange={(e) =>
                          updateBlockEdit(block, {
                            text: e.target.value,
                            deleted: e.target.value.trim() === '',
                          })
                        }
                        onKeyDown={(e) => {
                          if (e.key === 'Escape') {
                            e.preventDefault();
                            setEditingBlockId(null);
                          } else if (e.key === 'Enter' || e.key === 'Tab') {
                            e.preventDefault();
                            const step = e.shiftKey ? -1 : 1;
                            const nextBlock = currentPage.blocks[bIdx + step];
                            if (nextBlock) {
                              startInlineEdit(nextBlock, 0);
                            } else {
                              setEditingBlockId(null);
                            }
                          }
                        }}
                        style={{
                          left: `${block.left * 100}%`,
                          top: `${block.top * 100}%`,
                          width: `${inputWidthPct}%`,
                          height: `${Math.max(block.height * 100, 1.15)}%`,
                          background: block.bgColor?.hex || '#ffffff',
                          color: edited?.colorHex || block.colorHex || '#000000',
                          fontSize: `${activeFontSizePx}px`,
                          fontWeight: (edited?.isBold ?? block.isBold) ? 700 : 400,
                          fontStyle: (edited?.isItalic ?? block.isItalic) ? 'italic' : 'normal',
                          fontFamily: cssFontFamily,
                          lineHeight: 1,
                        }}
                      />
                    );
                  }

                  const displayWords =
                    isModified && !edited.deleted ? edited.text.trim().split(/\s+/).filter(Boolean) : [];
                  const useJustifiedPreview =
                    isModified &&
                    !edited.deleted &&
                    Boolean(edited.isJustified ?? block.isJustified) &&
                    displayWords.length >= 4;

                  return (
                    <div
                      key={block.id}
                      id={`pdf-text-block-${bIdx}`}
                      role="button"
                      tabIndex={mode === 'insert' ? -1 : 0}
                      title={
                        mode === 'edit-text'
                          ? `Clic para editar directamente: «${currentValue}»`
                          : currentValue
                      }
                      onClick={(e) => {
                        if (mode === 'insert') return;
                        e.stopPropagation();
                        const rect = e.currentTarget.getBoundingClientRect();
                        const relX = rect.width > 0 ? (e.clientX - rect.left) / rect.width : 1;
                        const estCaret = Math.round(
                          Math.max(0, Math.min(1, relX)) * currentValue.length
                        );
                        startInlineEdit(block, estCaret);
                      }}
                      className={`pdf-inline-block${showGuides && mode === 'edit-text' ? ' show-guides' : ''}${isModified ? ' is-modified' : ''}`}
                      style={{
                        left: `${block.left * 100}%`,
                        top: `${block.top * 100}%`,
                        width: `${block.width * 100}%`,
                        height: `${block.height * 100}%`,
                        background: isModified ? block.bgColor?.hex || '#ffffff' : 'transparent',
                        color: isModified ? edited.colorHex || '#000000' : 'transparent',
                        fontSize: `${activeFontSizePx}px`,
                        fontWeight: (edited?.isBold ?? block.isBold) ? 700 : 400,
                        fontStyle: (edited?.isItalic ?? block.isItalic) ? 'italic' : 'normal',
                        fontFamily: cssFontFamily,
                        lineHeight: 1,
                        justifyContent: useJustifiedPreview ? 'space-between' : 'flex-start',
                        pointerEvents: mode === 'insert' ? 'none' : 'auto',
                        overflow: isModified ? 'visible' : 'hidden',
                        zIndex: isModified ? 5 : 2,
                      }}
                    >
                      {isModified
                        ? edited.deleted
                          ? ''
                          : useJustifiedPreview
                            ? displayWords.map((w, wi) => <span key={wi}>{w}</span>)
                            : edited.text
                        : ''}
                    </div>
                  );
                })}

                {/* Custom inserted annotations */}
                {pageAnns.map((ann) =>
                  ann.type === 'text' ? (
                    <span
                      key={ann.id}
                      style={{
                        position: 'absolute',
                        left: `${ann.x * 100}%`,
                        top: `${ann.y * 100}%`,
                        color: ann.colorHex,
                        fontSize: `${Math.max(10, ann.fontSize * (frameWidth / currentPage.width))}px`,
                        fontWeight: 700,
                        whiteSpace: 'nowrap',
                        pointerEvents: 'none',
                        zIndex: 12,
                      }}
                    >
                      {ann.text}
                    </span>
                  ) : (
                    <div
                      key={ann.id}
                      style={{
                        position: 'absolute',
                        left: `${ann.x * 100}%`,
                        top: `${ann.y * 100}%`,
                        width: `${ann.w * 100}%`,
                        height: `${ann.h * 100}%`,
                        background: ann.type === 'whiteout' ? '#ffffff' : ann.colorHex,
                        opacity: ann.type === 'highlight' ? 0.34 : 1,
                        border: ann.type === 'whiteout' ? '1px dashed #cbd5e1' : 'none',
                        pointerEvents: 'none',
                        zIndex: 12,
                      }}
                    />
                  )
                )}
              </div>
            </div>

            <span className="field-helper">
              {mode === 'edit-text'
                ? 'Haz clic sobre cualquier palabra del documento para escribir directamente encima (Enter/Tab pasa al siguiente bloque · Esc termina).'
                : mode === 'insert'
                  ? 'Haz clic en cualquier zona del documento para añadir nuevo texto, resaltado o corrector blanco.'
                  : 'Usa Buscar y Reemplazar a la derecha para cambiar palabras en todo el documento de una vez.'}
            </span>

            {pages.length > 1 && (
              <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  disabled={pageIndex === 0}
                  onClick={() => {
                    setPageIndex((i) => Math.max(0, i - 1));
                    setSelectedBlockId(null);
                    setEditingBlockId(null);
                  }}
                >
                  <ChevronLeft size={15} /> Anterior
                </button>
                <span className="mono-chip">
                  Página {currentPageNum} / {pages.length}
                </span>
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  disabled={pageIndex === pages.length - 1}
                  onClick={() => {
                    setPageIndex((i) => Math.min(pages.length - 1, i + 1));
                    setSelectedBlockId(null);
                    setEditingBlockId(null);
                  }}
                >
                  Siguiente <ChevronRight size={15} />
                </button>
              </div>
            )}
          </div>
        )}
      </div>

      <aside className="workspace-sidebar">
        <div className="sidebar-body">
          <h2 className="sidebar-title">Editor Directo de PDF</h2>

          <div className="segmented">
            <button
              id="edit-tab-direct"
              type="button"
              className={`segmented-btn ${mode === 'edit-text' ? 'active' : ''}`}
              onClick={() => setMode('edit-text')}
            >
              Editar texto
            </button>
            <button
              id="edit-tab-replace"
              type="button"
              className={`segmented-btn ${mode === 'replace' ? 'active' : ''}`}
              onClick={() => setMode('replace')}
            >
              Reemplazar
            </button>
            <button
              id="edit-tab-insert"
              type="button"
              className={`segmented-btn ${mode === 'insert' ? 'active' : ''}`}
              onClick={() => setMode('insert')}
            >
              Añadir
            </button>
          </div>

          {mode === 'edit-text' && (
            <>
              {selectedEdit ? (
                <div className="field-group" style={{ gap: 12 }}>
                  <div className="field-label">
                    <span>Texto seleccionado (Pág. {selectedBlock.pageNumber})</span>
                    <button
                      type="button"
                      className="btn btn-ghost btn-sm"
                      style={{ padding: '2px 6px' }}
                      onClick={() => {
                        setEditsById((prev) => {
                          const copy = { ...prev };
                          delete copy[selectedBlock.id];
                          return copy;
                        });
                      }}
                    >
                      Restaurar
                    </button>
                  </div>

                  <textarea
                    id="inline-text-editor-input"
                    className="text-input"
                    rows={3}
                    value={selectedEdit.deleted ? '' : selectedEdit.text}
                    placeholder="(Texto borrado)"
                    onChange={(e) =>
                      updateSelectedEdit({
                        text: e.target.value,
                        deleted: e.target.value.trim() === '',
                      })
                    }
                  />

                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, fontSize: 11, color: 'var(--ink-secondary)' }}>
                    <span className="mono-chip" title="Fuente detectada en el PDF">
                      {selectedBlock.realFontName || 'Sans'} · {selectedBlock.fontSize} pt
                    </span>
                    {nativeProReady && (
                      <span className="mono-chip" style={{ color: '#15803d', borderColor: '#bbf7d0', background: '#f0fdf4' }}>
                        <Server size={11} style={{ marginRight: 4, verticalAlign: '-1px' }} />
                        Motor nativo PyMuPDF
                      </span>
                    )}
                  </div>

                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, alignItems: 'center' }}>
                    <label className="field-label" style={{ gap: 6, marginRight: 4 }}>
                      <span>Tamaño</span>
                      <input
                        type="number"
                        min={5}
                        max={72}
                        step={0.5}
                        className="text-input"
                        style={{ width: 68, padding: '6px 8px' }}
                        value={selectedEdit.newFontSize ?? selectedEdit.fontSize}
                        onChange={(e) => {
                          const parsed = parseFloat(e.target.value);
                          if (Number.isFinite(parsed)) {
                            updateSelectedEdit({ newFontSize: Math.max(5, parsed) });
                          }
                        }}
                      />
                    </label>

                    <label className="checkbox-row" style={{ padding: '6px 8px' }}>
                      <input
                        type="checkbox"
                        checked={Boolean(selectedEdit.isBold)}
                        onChange={(e) => updateSelectedEdit({ isBold: e.target.checked })}
                      />
                      <span>Negrita</span>
                    </label>

                    <label className="checkbox-row" style={{ padding: '6px 8px' }}>
                      <input
                        type="checkbox"
                        checked={Boolean(selectedEdit.isItalic)}
                        onChange={(e) => updateSelectedEdit({ isItalic: e.target.checked })}
                      />
                      <span>Cursiva</span>
                    </label>

                    <label className="checkbox-row" style={{ padding: '6px 8px' }}>
                      <input
                        type="checkbox"
                        checked={Boolean(selectedEdit.isJustified)}
                        onChange={(e) => updateSelectedEdit({ isJustified: e.target.checked })}
                      />
                      <span>Justificado</span>
                    </label>
                  </div>

                  <div className="swatch-row">
                    {COLORS.map((c) => (
                      <button
                        key={c.hex}
                        type="button"
                        className={`swatch-btn ${(selectedEdit.colorHex || '#000000') === c.hex ? 'active' : ''}`}
                        title={c.label}
                        onClick={() => updateSelectedEdit({ colorHex: c.hex })}
                      >
                        <span className="swatch-dot" style={{ backgroundColor: c.hex }} />
                      </button>
                    ))}
                  </div>

                  <button
                    id="delete-selected-text-btn"
                    type="button"
                    className="btn btn-secondary btn-sm btn-full"
                    onClick={() => updateSelectedEdit({ text: '', deleted: true })}
                  >
                    <Eraser size={14} /> Borrar este texto del PDF
                  </button>
                </div>
              ) : (
                <div className="info-box" style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontWeight: 600, color: 'var(--ink-primary)' }}>
                    <MousePointerClick size={15} />
                    Edita directo sobre el PDF
                  </div>
                  <span>
                    Haz clic en cualquier palabra del documento para escribir directamente encima,
                    como en Word o Acrobat. Usa <strong>Enter / Tab</strong> para pasar al siguiente
                    bloque y <strong>Esc</strong> para terminar.
                  </span>
                </div>
              )}
            </>
          )}

          {mode === 'replace' && (
            <div className="field-group" style={{ gap: 10 }}>
              <label className="field-label" htmlFor="find-text-input">Buscar texto</label>
              <input
                id="find-text-input"
                type="text"
                className="text-input"
                placeholder="Ej: Q4 o Producto"
                value={findQuery}
                onChange={(e) => setFindQuery(e.target.value)}
              />

              <label className="field-label" htmlFor="replace-text-input">Reemplazar por</label>
              <input
                id="replace-text-input"
                type="text"
                className="text-input"
                placeholder="Ej: 2027 (vacío para borrar)"
                value={replaceValue}
                onChange={(e) => setReplaceValue(e.target.value)}
              />

              <button
                id="run-find-replace-btn"
                type="button"
                className="btn btn-secondary btn-full"
                onClick={handleFindAndReplaceAll}
              >
                <Replace size={15} /> Reemplazar en todo el PDF
              </button>
            </div>
          )}

          {mode === 'insert' && (
            <div className="field-group" style={{ gap: 10 }}>
              <div className="segmented">
                <button type="button" className={`segmented-btn ${annType === 'text' ? 'active' : ''}`} onClick={() => setAnnType('text')}>
                  <Type size={13} /> Texto
                </button>
                <button type="button" className={`segmented-btn ${annType === 'highlight' ? 'active' : ''}`} onClick={() => setAnnType('highlight')}>
                  <Highlighter size={13} /> Resaltar
                </button>
                <button type="button" className={`segmented-btn ${annType === 'whiteout' ? 'active' : ''}`} onClick={() => setAnnType('whiteout')}>
                  <Eraser size={13} /> Borrar
                </button>
              </div>

              {annType === 'text' && (
                <>
                  <input
                    id="edit-text-input"
                    type="text"
                    className="text-input"
                    value={newText}
                    onChange={(e) => setNewText(e.target.value)}
                  />
                  <div className="field-group">
                    <label className="field-label">
                      <span>Tamaño</span>
                      <span className="mono-chip">{newFontSize} pt</span>
                    </label>
                    <input type="range" className="range-input" min={10} max={34} value={newFontSize} onChange={(e) => setNewFontSize(parseInt(e.target.value, 10))} />
                  </div>
                  <div className="swatch-row">
                    {COLORS.map((c) => (
                      <button key={c.hex} type="button" className={`swatch-btn ${newColorHex === c.hex ? 'active' : ''}`} onClick={() => setNewColorHex(c.hex)}>
                        <span className="swatch-dot" style={{ backgroundColor: c.hex }} />
                      </button>
                    ))}
                  </div>
                </>
              )}
            </div>
          )}

          {totalChanges > 0 && (
            <div className="field-group">
              <span className="field-label">Cambios listos ({totalChanges})</span>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 5, maxHeight: 150, overflowY: 'auto' }}>
                {textEditsList.map((ed) => (
                  <div
                    key={ed.id}
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      padding: '5px 9px',
                      borderRadius: 7,
                      background: 'var(--bg-page)',
                      border: '1px solid var(--border-subtle)',
                      fontSize: 12,
                      gap: 6,
                    }}
                  >
                    <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                      Pág.{ed.pageNumber}: {ed.deleted ? '(Borrado)' : ed.text}
                    </span>
                    <button
                      type="button"
                      className="icon-btn danger"
                      onClick={() =>
                        setEditsById((prev) => {
                          const copy = { ...prev };
                          delete copy[ed.id];
                          return copy;
                        })
                      }
                    >
                      <Trash2 size={12} />
                    </button>
                  </div>
                ))}
                {annotations.map((ann) => (
                  <div
                    key={ann.id}
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      padding: '5px 9px',
                      borderRadius: 7,
                      background: 'var(--bg-page)',
                      border: '1px solid var(--border-subtle)',
                      fontSize: 12,
                      gap: 6,
                    }}
                  >
                    <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                      + Pág.{ann.pageNumber}: {ann.type === 'text' ? ann.text : ann.type}
                    </span>
                    <button
                      type="button"
                      className="icon-btn danger"
                      onClick={() => setAnnotations((prev) => prev.filter((x) => x.id !== ann.id))}
                    >
                      <Trash2 size={12} />
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>

        <div className="sidebar-footer">
          <button
            id="run-edit-btn"
            type="button"
            className="btn btn-primary btn-lg btn-full"
            disabled={processing || totalChanges === 0}
            onClick={handleSave}
          >
            {processing ? (
              <>
                <Loader2 size={18} className="spin" /> Guardando PDF...
              </>
            ) : (
              <>
                <PenLine size={18} /> Guardar PDF editado ({totalChanges})
              </>
            )}
          </button>
        </div>
      </aside>
    </div>
  );
}
