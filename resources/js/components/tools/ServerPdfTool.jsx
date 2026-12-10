import { useEffect, useState } from 'react';
import { Loader2, Server } from 'lucide-react';
import Dropzone from '../Dropzone';
import ResultView from '../ResultView';
import ToolIcon from '../ToolIcon';
import {
  convertPdfToExcel,
  convertPdfToPdfa,
  convertPdfToPpt,
  extractImagesServer,
  grayscalePdfServer,
  repairPdfServer,
} from '../../utils/apiClient';
import {
  createSamplePdf,
  createSampleScannedTablePdf,
  formatBytes,
  inspectPdfSummary,
  triggerDownload,
} from '../../utils/pdfEngine';

const TOOL_CONFIG = {
  'pdf-a-ppt': {
    engineKey: 'pptx',
    engineTitle: 'Motor: PyMuPDF + python-pptx',
    engineDesc:
      'Convierte cada página en una diapositiva nítida e incluye el texto original en las notas del presentador.',
    outputLabel: 'Salida: Presentación PowerPoint (.pptx)',
    actionLabel: 'Convertir a PowerPoint',
    busyLabel: 'Generando presentación .pptx...',
    run: convertPdfToPpt,
  },
  'pdf-a-excel': {
    engineKey: 'excel',
    engineTitle: 'Motor: PyMuPDF Tablas + OpenPyXL',
    engineDesc:
      'Detecta tablas y filas estructuradas en cada página del PDF (con OCR automático si viene escaneado) y las exporta a Excel (.xlsx).',
    outputLabel: 'Salida: Hoja de cálculo Excel (.xlsx)',
    actionLabel: 'Convertir a Excel',
    busyLabel: 'Extrayendo tablas a .xlsx...',
    run: convertPdfToExcel,
  },
  'pdf-a-pdfa': {
    engineKey: 'ghostscript',
    engineTitle: 'Motor: Ghostscript ISO PDF/A-2b',
    engineDesc:
      'Convierte el documento al estándar ISO PDF/A-2b con fuentes y perfiles de color embebidos para archivo legal a largo plazo.',
    outputLabel: 'Salida: PDF/A-2b (Archivo ISO)',
    actionLabel: 'Convertir a PDF/A',
    busyLabel: 'Generando PDF/A-2b...',
    run: convertPdfToPdfa,
  },
  'reparar-pdf': {
    engineKey: 'qpdf',
    engineTitle: 'Motor: qpdf + Ghostscript Recovery',
    engineDesc:
      'Reconstruye tablas de referencias cruzadas dañadas, lineariza la estructura y recupera PDFs que no abren correctamente.',
    outputLabel: 'Salida: PDF reparado y verificado',
    actionLabel: 'Reparar PDF',
    busyLabel: 'Reconstruyendo estructura PDF...',
    run: repairPdfServer,
  },
  'extraer-imagenes': {
    engineKey: 'pymupdf',
    engineTitle: 'Motor: PyMuPDF Extractor Nativo (Nitro)',
    engineDesc:
      'Extrae todas las fotografías, gráficos y logos incrustados dentro del PDF a su resolución original sin recortarlos.',
    outputLabel: 'Salida: Archivo .ZIP con imágenes originales',
    actionLabel: 'Extraer imágenes originales',
    busyLabel: 'Extrayendo imágenes del PDF...',
    useImageSample: true,
    run: extractImagesServer,
  },
  'escala-grises': {
    engineKey: 'ghostscript',
    engineTitle: 'Motor: Ghostscript Grayscale (Nitro)',
    engineDesc:
      'Convierte textos, gráficos y fotos a escala de grises real (/DeviceGray) para ahorrar tinta de color al imprimir.',
    outputLabel: 'Salida: PDF en blanco y negro (escala de grises)',
    actionLabel: 'Convertir a Escala de Grises',
    busyLabel: 'Convirtiendo a escala de grises...',
    run: grayscalePdfServer,
  },
};

export default function ServerPdfTool({
  tool,
  backendStatus,
  initialFile,
  onConsumeInitial,
  onChainToTool,
  notify,
}) {
  const cfg = TOOL_CONFIG[tool.id];
  const engineReady = Boolean(backendStatus?.online && backendStatus?.engines?.[cfg?.engineKey]);

  const [file, setFile] = useState(null);
  const [summary, setSummary] = useState(null);
  const [loadingFile, setLoadingFile] = useState(false);
  const [processing, setProcessing] = useState(false);
  const [result, setResult] = useState(null);

  const loadFile = async (pdfFile) => {
    if (!pdfFile) return;
    setLoadingFile(true);
    setFile(pdfFile);
    try {
      const info = await inspectPdfSummary(pdfFile);
      setSummary(info);
    } catch {
      // For Reparar PDF, damaged files might not preview in PDF.js — still allow sending to backend!
      if (tool.id === 'reparar-pdf') {
        setSummary({ damaged: true });
      } else {
        notify('No se pudo leer este archivo PDF.', 'error');
        setFile(null);
      }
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
      const sample = cfg?.useImageSample
        ? await createSampleScannedTablePdf()
        : await createSamplePdf(0);
      await loadFile(sample);
    } finally {
      setLoadingFile(false);
    }
  };

  const handleRun = async () => {
    if (!file || !cfg) return;
    setProcessing(true);
    try {
      const res = await cfg.run(file);
      setResult(res);
      triggerDownload(res.blob, res.filename);
    } catch (err) {
      notify(err.message || 'Ocurrió un error procesando el archivo.', 'error');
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

        {loadingFile ? (
          <div className="loading-box">
            <Loader2 size={28} className="spin" />
            <span>Analizando PDF...</span>
          </div>
        ) : (
          <div className="wm-preview-stage">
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
                <div className="thumb-preview-wrap" style={{ flexDirection: 'column', gap: 10 }}>
                  <ToolIcon name={tool.icon} size={36} />
                  <span style={{ fontSize: 13 }}>Listo para reparar</span>
                </div>
              )}
              <div className="thumb-info">
                <span className="thumb-title" title={file?.name}>
                  {file?.name}
                </span>
                <span className="thumb-meta">{cfg?.outputLabel}</span>
              </div>
            </div>
          </div>
        )}
      </div>

      <aside className="workspace-sidebar">
        <div className="sidebar-body">
          <h2 className="sidebar-title">{tool.title}</h2>
          <div className="info-box" style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontWeight: 600, color: 'var(--ink-primary)' }}>
              <Server size={15} />
              {cfg?.engineTitle}
            </div>
            <span>{cfg?.engineDesc}</span>
          </div>

          {!engineReady && (
            <div
              className="info-box"
              style={{ borderColor: '#fecaca', background: '#fef2f2', color: '#991b1b' }}
            >
              El servidor backend no está disponible en este momento.
            </div>
          )}
        </div>

        <div className="sidebar-footer">
          <button
            id={`run-${tool.id}-btn`}
            type="button"
            className="btn btn-primary btn-lg btn-full"
            disabled={processing || !engineReady || !file}
            onClick={handleRun}
          >
            {processing ? (
              <>
                <Loader2 size={18} className="spin" />
                {cfg?.busyLabel}
              </>
            ) : (
              <>
                <ToolIcon name={tool.icon} size={18} />
                {cfg?.actionLabel}
              </>
            )}
          </button>
        </div>
      </aside>
    </div>
  );
}
