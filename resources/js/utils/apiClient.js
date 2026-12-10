import { formatBytes, stripExtension } from './pdfEngine';

const API_BASE = (
  import.meta.env.VITE_API_URL ||
  (typeof window !== 'undefined' && window.__CLAROPDF_BASE_URL__) ||
  ''
).replace(/\/$/, '');

async function parseError(response, fallback) {
  if (response.status === 413) {
    return 'El archivo supera el límite máximo permitido por el servidor.';
  }
  if (response.status === 429) {
    return 'Demasiadas solicitudes seguidas. Espera unos segundos e inténtalo de nuevo.';
  }
  try {
    const data = await response.json();
    if (data?.detail) return data.detail;
    if (data?.errors && typeof data.errors === 'object') {
      const firstList = Object.values(data.errors)[0];
      if (Array.isArray(firstList) && firstList[0]) return firstList[0];
    }
    if (data?.message) return data.message;
  } catch {
    // ignore JSON parse errors
  }
  return fallback;
}

export async function checkBackendHealth() {
  try {
    const res = await fetch(`${API_BASE}/api/health`, { cache: 'no-store' });
    if (!res.ok) return { online: false, engines: {} };
    const data = await res.json();
    return {
      online: data.status === 'ok',
      maxUploadMb: data.maxUploadMb || 50,
      engines: data.engines || {},
    };
  } catch {
    return { online: false, engines: {} };
  }
}

export async function compressPdfServer(file, level = 'recommended') {
  const form = new FormData();
  form.append('file', file);
  form.append('level', level);

  const res = await fetch(`${API_BASE}/api/compress`, {
    method: 'POST',
    body: form,
  });
  if (!res.ok) {
    throw new Error(await parseError(res, 'Error al comprimir en el servidor Ghostscript.'));
  }

  const blob = await res.blob();
  const originalSize = parseInt(res.headers.get('X-Original-Size') || `${file.size}`, 10);
  const outputSize = parseInt(res.headers.get('X-Output-Size') || `${blob.size}`, 10);
  const diff = originalSize - outputSize;
  const pct = originalSize > 0 ? Math.round((diff / originalSize) * 100) : 0;

  return {
    blob,
    filename: `${stripExtension(file.name)}-comprimido.pdf`,
    isPdf: true,
    summary:
      diff > 0
        ? `Comprimido con Ghostscript: −${pct}% (${formatBytes(originalSize)} → ${formatBytes(outputSize)}) · Texto vectorial intacto`
        : `Optimizado con Ghostscript (${formatBytes(outputSize)}). Tu archivo ya estaba al tamaño mínimo.`,
    savings: { originalSize, outputSize, savedPercent: Math.max(0, pct) },
  };
}

export async function convertOfficeToPdf(file) {
  const form = new FormData();
  form.append('file', file);

  const res = await fetch(`${API_BASE}/api/office-to-pdf`, {
    method: 'POST',
    body: form,
  });
  if (!res.ok) {
    throw new Error(await parseError(res, 'No se pudo convertir el documento Office a PDF.'));
  }

  const blob = await res.blob();
  return {
    blob,
    filename: `${stripExtension(file.name)}.pdf`,
    isPdf: true,
    summary: `Convertido fielmente a PDF con LibreOffice (${formatBytes(blob.size)}) · Sin marcas de agua`,
  };
}

export async function convertPdfToWord(file) {
  const form = new FormData();
  form.append('file', file);

  const res = await fetch(`${API_BASE}/api/pdf-to-word`, {
    method: 'POST',
    body: form,
  });
  if (!res.ok) {
    throw new Error(await parseError(res, 'No se pudo convertir el PDF a Word (.docx).'));
  }

  const blob = await res.blob();
  return {
    blob,
    filename: `${stripExtension(file.name)}.docx`,
    isPdf: false,
    summary: `Documento Word editable generado correctamente (${formatBytes(blob.size)})`,
  };
}

export async function protectPdfServer(file, { password, allowPrint = true }) {
  const form = new FormData();
  form.append('file', file);
  form.append('password', password);
  form.append('allow_print', String(allowPrint));

  const res = await fetch(`${API_BASE}/api/protect`, {
    method: 'POST',
    body: form,
  });
  if (!res.ok) {
    throw new Error(await parseError(res, 'No se pudo cifrar el PDF.'));
  }

  const blob = await res.blob();
  return {
    blob,
    filename: `${stripExtension(file.name)}-protegido.pdf`,
    isPdf: true,
    summary: `PDF cifrado con contraseña (AES-256) · ${allowPrint ? 'Impresión permitida' : 'Impresión bloqueada'}`,
  };
}

export async function unlockPdfServer(file, password) {
  const form = new FormData();
  form.append('file', file);
  form.append('password', password);

  const res = await fetch(`${API_BASE}/api/unlock`, {
    method: 'POST',
    body: form,
  });
  if (!res.ok) {
    throw new Error(await parseError(res, 'No se pudo desbloquear el PDF.'));
  }

  const blob = await res.blob();
  return {
    blob,
    filename: `${stripExtension(file.name)}-desbloqueado.pdf`,
    isPdf: true,
    summary: `Protección eliminada correctamente · PDF listo para editar o compartir`,
  };
}

export async function fetchSampleDocx() {
  const res = await fetch(`${API_BASE}/api/sample-docx`);
  if (!res.ok) {
    throw new Error('El servidor de conversión no está disponible para generar el .docx de ejemplo.');
  }
  const blob = await res.blob();
  return new File([blob], 'Propuesta-Proyecto-Ejemplo.docx', {
    type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  });
}

export async function ocrPdfServer(file, { language = 'spa', deskew = true, forceOcr = false }) {
  const form = new FormData();
  form.append('file', file);
  form.append('language', language);
  form.append('deskew', String(deskew));
  form.append('force_ocr', String(forceOcr));

  const res = await fetch(`${API_BASE}/api/ocr`, {
    method: 'POST',
    body: form,
  });
  if (!res.ok) {
    throw new Error(await parseError(res, 'No se pudo aplicar OCR a este PDF.'));
  }

  const blob = await res.blob();
  const langLabel =
    language === 'spa+eng' ? 'Español + Inglés' : language === 'eng' ? 'Inglés' : 'Español';
  return {
    blob,
    filename: `${stripExtension(file.name)}-ocr.pdf`,
    isPdf: true,
    summary: `OCR aplicado con Tesseract (${langLabel}) · Tu PDF ahora es buscable y seleccionable`,
  };
}

export async function fetchSampleScannedPdf() {
  const res = await fetch(`${API_BASE}/api/sample-scanned-pdf`);
  if (!res.ok) {
    throw new Error('El servidor OCR no está disponible para generar el PDF escaneado de ejemplo.');
  }
  const blob = await res.blob();
  return new File([blob], 'Factura-Escaneada-Ejemplo.pdf', {
    type: 'application/pdf',
  });
}

export async function fetchSampleOfficeFile(kind = 'docx') {
  const map = {
    docx: {
      url: '/api/sample-docx',
      name: 'Propuesta-Proyecto-Ejemplo.docx',
      mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    },
    xlsx: {
      url: '/api/sample-xlsx',
      name: 'Presupuesto-Trimestral-Ejemplo.xlsx',
      mime: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    },
    pptx: {
      url: '/api/sample-pptx',
      name: 'Presentacion-Producto-Ejemplo.pptx',
      mime: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    },
  };
  const cfg = map[kind] || map.docx;
  const res = await fetch(`${API_BASE}${cfg.url}`);
  if (!res.ok) {
    throw new Error('El servidor de conversión no está disponible para el archivo de ejemplo.');
  }
  const blob = await res.blob();
  return new File([blob], cfg.name, { type: cfg.mime });
}

export async function convertPdfToPpt(file) {
  const form = new FormData();
  form.append('file', file);
  const res = await fetch(`${API_BASE}/api/pdf-to-ppt`, { method: 'POST', body: form });
  if (!res.ok) throw new Error(await parseError(res, 'No se pudo convertir el PDF a PowerPoint.'));
  const blob = await res.blob();
  return {
    blob,
    filename: `${stripExtension(file.name)}.pptx`,
    isPdf: false,
    summary: `Presentación PowerPoint (.pptx) creada con notas de texto (${formatBytes(blob.size)})`,
  };
}

export async function convertPdfToExcel(file, { useOcr = 'auto', language = 'spa' } = {}) {
  const form = new FormData();
  form.append('file', file);
  form.append('use_ocr', useOcr);
  form.append('language', language);
  const res = await fetch(`${API_BASE}/api/pdf-to-excel`, { method: 'POST', body: form });
  if (!res.ok) throw new Error(await parseError(res, 'No se pudo extraer datos a Excel.'));
  const blob = await res.blob();
  const ocrUsed = res.headers.get('X-Ocr-Applied') === 'true';
  const rowsCount = res.headers.get('X-Rows-Extracted');
  const rowsInfo = rowsCount ? ` · ${rowsCount} filas extraídas` : '';
  return {
    blob,
    filename: `${stripExtension(file.name)}.xlsx`,
    isPdf: false,
    summary: ocrUsed
      ? `Datos reconocidos con OCR Tesseract y exportados a Excel (.xlsx)${rowsInfo} (${formatBytes(blob.size)})`
      : `Hoja de cálculo Excel (.xlsx) generada correctamente${rowsInfo} (${formatBytes(blob.size)})`,
  };
}

export async function convertPdfToPdfa(file) {
  const form = new FormData();
  form.append('file', file);
  const res = await fetch(`${API_BASE}/api/pdf-to-pdfa`, { method: 'POST', body: form });
  if (!res.ok) throw new Error(await parseError(res, 'No se pudo convertir a formato PDF/A.'));
  const blob = await res.blob();
  return {
    blob,
    filename: `${stripExtension(file.name)}-pdfa.pdf`,
    isPdf: true,
    summary: `Convertido a estándar ISO PDF/A-2b para archivo a largo plazo (${formatBytes(blob.size)})`,
  };
}

export async function repairPdfServer(file) {
  const form = new FormData();
  form.append('file', file);
  const res = await fetch(`${API_BASE}/api/repair`, { method: 'POST', body: form });
  if (!res.ok) throw new Error(await parseError(res, 'No se pudo reparar el archivo PDF.'));
  const blob = await res.blob();
  return {
    blob,
    filename: `${stripExtension(file.name)}-reparado.pdf`,
    isPdf: true,
    summary: `Estructura PDF reconstruida y verificada (${formatBytes(blob.size)})`,
  };
}

export async function convertHtmlToPdf({ file = null, htmlContent = '', title = 'documento-web' }) {
  const form = new FormData();
  if (file) form.append('file', file);
  if (htmlContent) form.append('html_content', htmlContent);
  form.append('title', title);
  const res = await fetch(`${API_BASE}/api/html-to-pdf`, { method: 'POST', body: form });
  if (!res.ok) throw new Error(await parseError(res, 'No se pudo convertir HTML a PDF.'));
  const blob = await res.blob();
  const base = file ? stripExtension(file.name) : title;
  return {
    blob,
    filename: `${base}.pdf`,
    isPdf: true,
    summary: `Documento HTML renderizado a PDF correctamente (${formatBytes(blob.size)})`,
  };
}

export async function convertPdfToMarkdown(file) {
  const form = new FormData();
  form.append('file', file);
  const res = await fetch(`${API_BASE}/api/pdf-to-markdown`, { method: 'POST', body: form });
  if (!res.ok) throw new Error(await parseError(res, 'No se pudo convertir el PDF a Markdown.'));
  return res.json();
}

export async function extractImagesServer(file) {
  const form = new FormData();
  form.append('file', file);
  const res = await fetch(`${API_BASE}/api/extract-images`, { method: 'POST', body: form });
  if (!res.ok) throw new Error(await parseError(res, 'No se encontraron imágenes incrustadas en este PDF.'));
  const blob = await res.blob();
  const count = res.headers.get('X-Rows-Extracted') || '';
  return {
    blob,
    filename: `${stripExtension(file.name)}-imagenes-extraidas.zip`,
    isPdf: false,
    summary: count
      ? `${count} ${count === '1' ? 'imagen original extraída' : 'imágenes originales extraídas'} en ZIP (${formatBytes(blob.size)})`
      : `Imágenes incrustadas extraídas en ZIP (${formatBytes(blob.size)})`,
  };
}

export async function grayscalePdfServer(file) {
  const form = new FormData();
  form.append('file', file);
  const res = await fetch(`${API_BASE}/api/grayscale`, { method: 'POST', body: form });
  if (!res.ok) throw new Error(await parseError(res, 'No se pudo convertir el PDF a escala de grises.'));
  const blob = await res.blob();
  return {
    blob,
    filename: `${stripExtension(file.name)}-gris.pdf`,
    isPdf: true,
    summary: `Convertido a escala de grises listo para impresión B/N (${formatBytes(blob.size)})`,
  };
}

export async function editPdfServer(file, { textEdits = [], annotations = [] }) {
  const form = new FormData();
  form.append('file', file);
  form.append('payload', JSON.stringify({ textEdits, annotations }));

  const res = await fetch(`${API_BASE}/api/edit-pdf`, { method: 'POST', body: form });
  if (!res.ok) {
    throw new Error(await parseError(res, 'No se pudieron guardar las ediciones nativas en el servidor.'));
  }

  const blob = await res.blob();
  const totalChanges = textEdits.length + annotations.length;
  return {
    blob,
    filename: `${stripExtension(file.name)}-editado.pdf`,
    isPdf: true,
    summary: `${totalChanges} ${totalChanges === 1 ? 'cambio aplicado' : 'cambios aplicados'} con motor nativo PyMuPDF (${textEdits.length} textos editados · ${annotations.length} anotaciones · fuentes y formato preservados)`,
  };
}



