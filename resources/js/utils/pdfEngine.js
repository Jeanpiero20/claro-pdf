import { PDFDocument, StandardFonts, degrees, rgb } from 'pdf-lib';
import * as pdfjsLib from 'pdfjs-dist';
import pdfWorkerSource from 'pdfjs-dist/build/pdf.worker.min.mjs?raw';
import JSZip from 'jszip';

const pdfWorkerBlobUrl = URL.createObjectURL(
  new Blob([pdfWorkerSource], { type: 'text/javascript' })
);
pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerBlobUrl;

export function formatBytes(bytes) {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB'];
  const idx = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
  const value = bytes / Math.pow(1024, idx);
  return `${value >= 10 || idx === 0 ? value.toFixed(0) : value.toFixed(1)} ${units[idx]}`;
}

export function stripExtension(filename) {
  return filename.replace(/\.[^/.]+$/, '');
}

export function triggerDownload(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}

/**
 * Parse a human page range like "1-3, 5, 7-9" into a sorted unique 1-based array.
 */
export function parsePageRanges(input, maxPages) {
  const result = new Set();
  if (!input || !input.trim()) return [];
  const parts = input.split(',');
  for (const raw of parts) {
    const token = raw.trim();
    if (!token) continue;
    if (token.includes('-')) {
      const [startStr, endStr] = token.split('-').map((s) => s.trim());
      const start = parseInt(startStr, 10);
      const end = parseInt(endStr, 10);
      if (Number.isNaN(start) || Number.isNaN(end)) continue;
      const from = Math.max(1, Math.min(start, end));
      const to = Math.min(maxPages, Math.max(start, end));
      for (let p = from; p <= to; p++) result.add(p);
    } else {
      const num = parseInt(token, 10);
      if (!Number.isNaN(num) && num >= 1 && num <= maxPages) {
        result.add(num);
      }
    }
  }
  return Array.from(result).sort((a, b) => a - b);
}

/**
 * Format sorted 1-based page array back to compact range string ("1-3, 5").
 */
export function formatPageRanges(pages) {
  if (!pages.length) return '';
  const sorted = [...new Set(pages)].sort((a, b) => a - b);
  const ranges = [];
  let start = sorted[0];
  let prev = sorted[0];
  for (let i = 1; i < sorted.length; i++) {
    if (sorted[i] === prev + 1) {
      prev = sorted[i];
    } else {
      ranges.push(start === prev ? `${start}` : `${start}-${prev}`);
      start = sorted[i];
      prev = sorted[i];
    }
  }
  ranges.push(start === prev ? `${start}` : `${start}-${prev}`);
  return ranges.join(', ');
}

/**
 * Render the first page thumbnail + page count of a PDF file (fast, for Merge list).
 */
export async function inspectPdfSummary(file) {
  const data = new Uint8Array(await file.arrayBuffer());
  const loadingTask = pdfjsLib.getDocument({ data });
  const pdf = await loadingTask.promise;
  const pageCount = pdf.numPages;

  const page = await pdf.getPage(1);
  const baseViewport = page.getViewport({ scale: 1 });
  const scale = Math.min(260 / baseViewport.width, 340 / baseViewport.height, 1.2);
  const viewport = page.getViewport({ scale });

  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(viewport.width));
  canvas.height = Math.max(1, Math.round(viewport.height));
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  await page.render({ canvasContext: ctx, viewport }).promise;
  const thumbnail = canvas.toDataURL('image/jpeg', 0.82);
  await loadingTask.destroy();

  return { pageCount, thumbnail };
}

/**
 * Render thumbnails for all pages of a PDF file.
 */
export async function renderPdfPages(file, { targetWidth = 280 } = {}) {
  const data = new Uint8Array(await file.arrayBuffer());
  const loadingTask = pdfjsLib.getDocument({ data });
  const pdf = await loadingTask.promise;
  const pages = [];

  for (let i = 1; i <= pdf.numPages; i++) {
    const page = await pdf.getPage(i);
    const baseViewport = page.getViewport({ scale: 1 });
    const scale = Math.min(targetWidth / baseViewport.width, 1.8);
    const viewport = page.getViewport({ scale });

    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(viewport.width));
    canvas.height = Math.max(1, Math.round(viewport.height));
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    await page.render({ canvasContext: ctx, viewport }).promise;
    pages.push({
      pageNumber: i,
      width: baseViewport.width,
      height: baseViewport.height,
      thumbnail: canvas.toDataURL('image/jpeg', 0.85),
    });
  }

  await loadingTask.destroy();
  return pages;
}

/**
 * 1. Merge multiple PDFs into a single PDF.
 */
export async function mergePdfs(files) {
  const merged = await PDFDocument.create();
  let totalPages = 0;

  for (const file of files) {
    const bytes = await file.arrayBuffer();
    const src = await PDFDocument.load(bytes, { ignoreEncryption: true });
    const indices = src.getPageIndices();
    const copied = await merged.copyPages(src, indices);
    for (const page of copied) {
      merged.addPage(page);
      totalPages++;
    }
  }

  const outBytes = await merged.save();
  const blob = new Blob([outBytes], { type: 'application/pdf' });
  return {
    blob,
    filename: 'claropdf-unido.pdf',
    isPdf: true,
    summary: `${files.length} archivos combinados · ${totalPages} páginas en total`,
  };
}

/**
 * 2. Split PDF: extract selected pages (single PDF or ZIP) or split every N pages (ZIP).
 */
export async function splitPdf(file, options) {
  const { mode, selectedPages, extractAsSeparate, chunkSize } = options;
  const srcBytes = await file.arrayBuffer();
  const srcDoc = await PDFDocument.load(srcBytes, { ignoreEncryption: true });
  const totalPages = srcDoc.getPageCount();
  const baseName = stripExtension(file.name);

  if (mode === 'extract') {
    const validPages = [...new Set(selectedPages)]
      .filter((p) => p >= 1 && p <= totalPages)
      .sort((a, b) => a - b);

    if (!validPages.length) {
      throw new Error('Selecciona al menos una página para extraer.');
    }

    if (!extractAsSeparate || validPages.length === 1) {
      const outDoc = await PDFDocument.create();
      const copied = await outDoc.copyPages(
        srcDoc,
        validPages.map((p) => p - 1)
      );
      copied.forEach((p) => outDoc.addPage(p));
      const outBytes = await outDoc.save();
      return {
        blob: new Blob([outBytes], { type: 'application/pdf' }),
        filename: `${baseName}-extraido.pdf`,
        isPdf: true,
        summary: `${validPages.length} ${validPages.length === 1 ? 'página extraída' : 'páginas extraídas'} de ${totalPages}`,
      };
    }

    const zip = new JSZip();
    for (const p of validPages) {
      const single = await PDFDocument.create();
      const [copied] = await single.copyPages(srcDoc, [p - 1]);
      single.addPage(copied);
      zip.file(`${baseName}-pagina-${p}.pdf`, await single.save());
    }
    const zipBlob = await zip.generateAsync({ type: 'blob' });
    return {
      blob: zipBlob,
      filename: `${baseName}-paginas.zip`,
      isPdf: false,
      summary: `${validPages.length} archivos PDF individuales empaquetados en ZIP`,
    };
  }

  // Fixed chunk mode
  const size = Math.max(1, parseInt(chunkSize, 10) || 1);
  const zip = new JSZip();
  let partNum = 0;

  for (let start = 0; start < totalPages; start += size) {
    partNum++;
    const end = Math.min(start + size, totalPages);
    const indices = [];
    for (let i = start; i < end; i++) indices.push(i);

    const partDoc = await PDFDocument.create();
    const copied = await partDoc.copyPages(srcDoc, indices);
    copied.forEach((p) => partDoc.addPage(p));
    zip.file(`${baseName}-parte-${partNum}.pdf`, await partDoc.save());
  }

  const zipBlob = await zip.generateAsync({ type: 'blob' });
  return {
    blob: zipBlob,
    filename: `${baseName}-dividido.zip`,
    isPdf: false,
    summary: `Dividido en ${partNum} archivos PDF (bloques de ${size} ${size === 1 ? 'página' : 'páginas'})`,
  };
}

/**
 * 3. Organize & Rotate PDF pages.
 * pageSpecs: Array<{ sourcePageIndex (0-based), rotationDelta (0|90|180|270) }>
 */
export async function organizePdf(file, pageSpecs) {
  if (!pageSpecs.length) {
    throw new Error('Debe quedar al menos una página en el documento.');
  }

  const srcBytes = await file.arrayBuffer();
  const srcDoc = await PDFDocument.load(srcBytes, { ignoreEncryption: true });
  const outDoc = await PDFDocument.create();

  for (const spec of pageSpecs) {
    const [copied] = await outDoc.copyPages(srcDoc, [spec.sourcePageIndex]);
    const currentRot = copied.getRotation().angle || 0;
    const nextRot = (currentRot + (spec.rotationDelta || 0)) % 360;
    copied.setRotation(degrees(nextRot));
    outDoc.addPage(copied);
  }

  const outBytes = await outDoc.save();
  const baseName = stripExtension(file.name);
  return {
    blob: new Blob([outBytes], { type: 'application/pdf' }),
    filename: `${baseName}-organizado.pdf`,
    isPdf: true,
    summary: `Documento actualizado con ${pageSpecs.length} ${pageSpecs.length === 1 ? 'página' : 'páginas'}`,
  };
}

/**
 * 3b. Organize & Reorder pages across one or multiple source PDFs.
 * sourceMap: Record<sourceId, File>
 * pageSpecs: Array<{ sourceId, sourcePageIndex (0-based), rotationDelta }>
 */
export async function organizeMultiPdf(sourceMap, pageSpecs, outputBaseName = 'documento') {
  if (!pageSpecs.length) {
    throw new Error('Debe quedar al menos una página en el documento.');
  }

  const loadedDocs = {};
  const outDoc = await PDFDocument.create();

  for (const spec of pageSpecs) {
    if (!loadedDocs[spec.sourceId]) {
      const srcFile = sourceMap[spec.sourceId];
      const bytes = await srcFile.arrayBuffer();
      loadedDocs[spec.sourceId] = await PDFDocument.load(bytes, { ignoreEncryption: true });
    }
    const [copied] = await outDoc.copyPages(loadedDocs[spec.sourceId], [spec.sourcePageIndex]);
    const currentRot = copied.getRotation().angle || 0;
    const nextRot = (currentRot + (spec.rotationDelta || 0)) % 360;
    copied.setRotation(degrees(nextRot));
    outDoc.addPage(copied);
  }

  const outBytes = await outDoc.save();
  const cleanBase = stripExtension(outputBaseName);
  return {
    blob: new Blob([outBytes], { type: 'application/pdf' }),
    filename: `${cleanBase}-reordenado.pdf`,
    isPdf: true,
    summary: `Documento reordenado con ${pageSpecs.length} ${pageSpecs.length === 1 ? 'página' : 'páginas'} en el orden exacto`,
  };
}

/**
 * Helper: convert any browser-supported image File (including WebP) to PNG bytes via Canvas.
 */
async function imageFileToPngBytes(file) {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = reject;
      el.src = url;
    });
    const canvas = document.createElement('canvas');
    canvas.width = img.naturalWidth;
    canvas.height = img.naturalHeight;
    const ctx = canvas.getContext('2d');
    ctx.drawImage(img, 0, 0);
    const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/png'));
    return new Uint8Array(await blob.arrayBuffer());
  } finally {
    URL.revokeObjectURL(url);
  }
}

/**
 * 4. Convert JPG / PNG / WebP images into a PDF document.
 */
export async function imagesToPdf(files, options) {
  const { pageSize = 'a4', orientation = 'portrait', margin = 'small' } = options;
  const doc = await PDFDocument.create();

  const marginPt = margin === 'none' ? 0 : margin === 'large' ? 54 : 28;
  const pageDims = {
    a4: [595.28, 841.89],
    letter: [612, 792],
  };

  for (const file of files) {
    let embedded;
    const type = (file.type || '').toLowerCase();

    if (type === 'image/jpeg' || type === 'image/jpg') {
      embedded = await doc.embedJpg(await file.arrayBuffer());
    } else if (type === 'image/png') {
      embedded = await doc.embedPng(await file.arrayBuffer());
    } else {
      const pngBytes = await imageFileToPngBytes(file);
      embedded = await doc.embedPng(pngBytes);
    }

    const imgW = embedded.width;
    const imgH = embedded.height;

    if (pageSize === 'fit') {
      const pageW = imgW + marginPt * 2;
      const pageH = imgH + marginPt * 2;
      const page = doc.addPage([pageW, pageH]);
      page.drawImage(embedded, {
        x: marginPt,
        y: marginPt,
        width: imgW,
        height: imgH,
      });
    } else {
      const [baseW, baseH] = pageDims[pageSize] || pageDims.a4;
      const pageW = orientation === 'landscape' ? baseH : baseW;
      const pageH = orientation === 'landscape' ? baseW : baseH;
      const page = doc.addPage([pageW, pageH]);

      const maxW = Math.max(10, pageW - marginPt * 2);
      const maxH = Math.max(10, pageH - marginPt * 2);
      const ratio = Math.min(maxW / imgW, maxH / imgH);
      const drawW = imgW * ratio;
      const drawH = imgH * ratio;

      page.drawImage(embedded, {
        x: (pageW - drawW) / 2,
        y: (pageH - drawH) / 2,
        width: drawW,
        height: drawH,
      });
    }
  }

  const outBytes = await doc.save();
  return {
    blob: new Blob([outBytes], { type: 'application/pdf' }),
    filename: 'claropdf-imagenes.pdf',
    isPdf: true,
    summary: `${files.length} ${files.length === 1 ? 'imagen convertida' : 'imágenes convertidas'} a PDF`,
  };
}

/**
 * 5. Export PDF pages to JPG or PNG (single file or ZIP).
 */
export async function pdfToImages(file, options, onProgress) {
  const { format = 'jpeg', scale = 2, selectedPages = [] } = options;
  const data = new Uint8Array(await file.arrayBuffer());
  const loadingTask = pdfjsLib.getDocument({ data });
  const pdf = await loadingTask.promise;
  const pagesToExport = selectedPages.length
    ? [...new Set(selectedPages)].sort((a, b) => a - b)
    : Array.from({ length: pdf.numPages }, (_, i) => i + 1);

  const mime = format === 'png' ? 'image/png' : 'image/jpeg';
  const ext = format === 'png' ? 'png' : 'jpg';
  const baseName = stripExtension(file.name);

  const rendered = [];
  for (let i = 0; i < pagesToExport.length; i++) {
    const pageNum = pagesToExport[i];
    const page = await pdf.getPage(pageNum);
    const viewport = page.getViewport({ scale });

    const canvas = document.createElement('canvas');
    canvas.width = Math.round(viewport.width);
    canvas.height = Math.round(viewport.height);
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    await page.render({ canvasContext: ctx, viewport }).promise;
    const blob = await new Promise((resolve) => canvas.toBlob(resolve, mime, 0.92));
    rendered.push({ pageNum, blob });
    if (onProgress) onProgress(i + 1, pagesToExport.length);
  }

  await loadingTask.destroy();

  if (rendered.length === 1) {
    return {
      blob: rendered[0].blob,
      filename: `${baseName}-pagina-${rendered[0].pageNum}.${ext}`,
      isPdf: false,
      summary: `1 página exportada en formato ${ext.toUpperCase()} (${scale}×)`,
    };
  }

  const zip = new JSZip();
  for (const item of rendered) {
    zip.file(`${baseName}-pagina-${String(item.pageNum).padStart(2, '0')}.${ext}`, item.blob);
  }
  const zipBlob = await zip.generateAsync({ type: 'blob' });
  return {
    blob: zipBlob,
    filename: `${baseName}-imagenes-${ext}.zip`,
    isPdf: false,
    summary: `${rendered.length} páginas exportadas en ${ext.toUpperCase()} dentro de un ZIP`,
  };
}

/**
 * 6. Compress PDF: structural cleanup or balanced/extreme JPEG re-encoding.
 */
export async function compressPdf(file, options, onProgress) {
  const { level = 'recommended' } = options; // 'basic' | 'recommended' | 'extreme'
  const originalSize = file.size;
  const baseName = stripExtension(file.name);

  if (level === 'basic') {
    const srcBytes = await file.arrayBuffer();
    const doc = await PDFDocument.load(srcBytes, { ignoreEncryption: true });
    doc.setTitle('');
    doc.setAuthor('');
    doc.setSubject('');
    doc.setKeywords([]);
    doc.setProducer('');
    doc.setCreator('');
    const outBytes = await doc.save({ useObjectStreams: true, addDefaultPage: false });
    const blob = new Blob([outBytes], { type: 'application/pdf' });
    const diff = originalSize - blob.size;
    const pct = originalSize > 0 ? Math.round((diff / originalSize) * 100) : 0;
    return {
      blob,
      filename: `${baseName}-comprimido.pdf`,
      isPdf: true,
      summary:
        diff > 0
          ? `Optimización estructural completada: redujiste ${pct}% (${formatBytes(originalSize)} → ${formatBytes(blob.size)})`
          : `Estructura optimizada (${formatBytes(blob.size)}). Este archivo ya estaba altamente comprimido.`,
      savings: { originalSize, outputSize: blob.size, savedPercent: pct },
    };
  }

  const preset =
    level === 'extreme'
      ? { scale: 1.15, quality: 0.5 }
      : { scale: 1.5, quality: 0.72 };

  const data = new Uint8Array(await file.arrayBuffer());
  const loadingTask = pdfjsLib.getDocument({ data });
  const pdf = await loadingTask.promise;
  const outDoc = await PDFDocument.create();

  for (let i = 1; i <= pdf.numPages; i++) {
    const page = await pdf.getPage(i);
    const baseViewport = page.getViewport({ scale: 1 });
    const renderViewport = page.getViewport({ scale: preset.scale });

    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(renderViewport.width));
    canvas.height = Math.max(1, Math.round(renderViewport.height));
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    await page.render({ canvasContext: ctx, viewport: renderViewport }).promise;
    const jpegBlob = await new Promise((resolve) =>
      canvas.toBlob(resolve, 'image/jpeg', preset.quality)
    );
    const embedded = await outDoc.embedJpg(await jpegBlob.arrayBuffer());

    const outPage = outDoc.addPage([baseViewport.width, baseViewport.height]);
    outPage.drawImage(embedded, {
      x: 0,
      y: 0,
      width: baseViewport.width,
      height: baseViewport.height,
    });

    if (onProgress) onProgress(i, pdf.numPages);
  }

  await loadingTask.destroy();
  const outBytes = await outDoc.save({ useObjectStreams: true });
  let finalBlob = new Blob([outBytes], { type: 'application/pdf' });

  // Safeguard: never return a larger file than the original/structural version
  if (finalBlob.size >= originalSize) {
    const srcDoc = await PDFDocument.load(await file.arrayBuffer(), { ignoreEncryption: true });
    const structuralBytes = await srcDoc.save({ useObjectStreams: true, addDefaultPage: false });
    const structuralBlob = new Blob([structuralBytes], { type: 'application/pdf' });
    finalBlob = structuralBlob.size < originalSize ? structuralBlob : new Blob([await file.arrayBuffer()], { type: 'application/pdf' });
  }

  const diff = originalSize - finalBlob.size;
  const pct = originalSize > 0 ? Math.round((diff / originalSize) * 100) : 0;

  return {
    blob: finalBlob,
    filename: `${baseName}-comprimido.pdf`,
    isPdf: true,
    summary:
      diff > 0
        ? `Peso reducido un ${pct}% (${formatBytes(originalSize)} → ${formatBytes(finalBlob.size)})`
        : `Tu PDF ya estaba al tamaño mínimo (${formatBytes(finalBlob.size)}); conservamos la versión más ligera sin pérdida de calidad.`,
    savings: { originalSize, outputSize: finalBlob.size, savedPercent: Math.max(0, pct) },
  };
}

/**
 * 7. Sign PDF: place a PNG signature image on a specific page or all pages.
 * Coordinates are normalized (0..1) from top-left of the preview page.
 */
export async function signPdf(file, options) {
  const {
    signatureDataUrl,
    targetPage = 1, // 1-based
    applyAllPages = false,
    xRatio = 0.62,
    yRatio = 0.78,
    widthRatio = 0.28,
  } = options;

  if (!signatureDataUrl) {
    throw new Error('Crea o sube una firma antes de aplicarla al PDF.');
  }

  const srcBytes = await file.arrayBuffer();
  const doc = await PDFDocument.load(srcBytes, { ignoreEncryption: true });

  const sigResp = await fetch(signatureDataUrl);
  const sigBytes = await sigResp.arrayBuffer();
  const embeddedSig = await doc.embedPng(sigBytes);
  const aspect = embeddedSig.height / Math.max(1, embeddedSig.width);

  const pages = doc.getPages();
  const indices = applyAllPages
    ? pages.map((_, i) => i)
    : [Math.min(Math.max(0, targetPage - 1), pages.length - 1)];

  for (const idx of indices) {
    const page = pages[idx];
    const { width, height } = page.getSize();
    const drawW = width * widthRatio;
    const drawH = drawW * aspect;

    // Convert top-left normalized coordinates to PDF bottom-left origin
    const x = Math.min(Math.max(0, xRatio * width), Math.max(0, width - drawW));
    const yFromTop = yRatio * height;
    const y = Math.min(Math.max(0, height - yFromTop - drawH), Math.max(0, height - drawH));

    page.drawImage(embeddedSig, { x, y, width: drawW, height: drawH });
  }

  const outBytes = await doc.save();
  const baseName = stripExtension(file.name);
  return {
    blob: new Blob([outBytes], { type: 'application/pdf' }),
    filename: `${baseName}-firmado.pdf`,
    isPdf: true,
    summary: applyAllPages
      ? `Firma aplicada en las ${pages.length} páginas del documento`
      : `Firma aplicada en la página ${indices[0] + 1} de ${pages.length}`,
  };
}

/**
 * 8. Add clean page numbers to a PDF (no watermarks).
 */
export async function numberPagesPdf(file, options) {
  const {
    position = 'bottom-center', // 'bottom-left' | 'bottom-center' | 'bottom-right' | 'top-left' | 'top-center' | 'top-right'
    format = 'page-of', // 'simple' | 'slash' | 'page-of'
    startNumber = 1,
    skipFirstPage = false,
    fontSize = 11,
  } = options;

  const srcBytes = await file.arrayBuffer();
  const doc = await PDFDocument.load(srcBytes, { ignoreEncryption: true });
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const pages = doc.getPages();
  const totalCount = skipFirstPage ? Math.max(1, pages.length - 1) : pages.length;

  let numbered = 0;
  pages.forEach((page, idx) => {
    if (skipFirstPage && idx === 0) return;
    numbered++;

    const currentNum = startNumber + numbered - 1;
    const totalNum = startNumber + totalCount - 1;
    let label = `${currentNum}`;
    if (format === 'slash') label = `${currentNum} / ${totalNum}`;
    if (format === 'page-of') label = `Página ${currentNum} de ${totalNum}`;

    const { width, height } = page.getSize();
    const textW = font.widthOfTextAtSize(label, fontSize);
    const marginX = 36;
    const marginY = 24;

    let x = (width - textW) / 2;
    if (position.endsWith('left')) x = marginX;
    if (position.endsWith('right')) x = Math.max(marginX, width - textW - marginX);

    const y = position.startsWith('top') ? height - fontSize - marginY : marginY;

    page.drawText(label, {
      x,
      y,
      size: fontSize,
      font,
      color: rgb(0.28, 0.28, 0.32),
    });
  });

  const outBytes = await doc.save();
  const baseName = stripExtension(file.name);
  return {
    blob: new Blob([outBytes], { type: 'application/pdf' }),
    filename: `${baseName}-numerado.pdf`,
    isPdf: true,
    summary: `${numbered} ${numbered === 1 ? 'página numerada' : 'páginas numeradas'} correctamente`,
  };
}

/**
 * 9. Extract readable text from a PDF page-by-page.
 */
export async function extractPdfText(file) {
  const data = new Uint8Array(await file.arrayBuffer());
  const loadingTask = pdfjsLib.getDocument({ data });
  const pdf = await loadingTask.promise;
  const pagesText = [];

  for (let i = 1; i <= pdf.numPages; i++) {
    const page = await pdf.getPage(i);
    const textContent = await page.getTextContent();

    let lastY = null;
    let lines = [];
    let currentLine = '';

    for (const item of textContent.items) {
      if (!('str' in item)) continue;
      const y = item.transform ? Math.round(item.transform[5]) : null;
      if (lastY !== null && y !== null && Math.abs(y - lastY) > 6) {
        if (currentLine.trim()) lines.push(currentLine.trim());
        currentLine = item.str;
      } else {
        currentLine += (currentLine && !currentLine.endsWith(' ') && !item.str.startsWith(' ') ? ' ' : '') + item.str;
      }
      lastY = y;
    }
    if (currentLine.trim()) lines.push(currentLine.trim());

    pagesText.push({
      pageNumber: i,
      text: lines.join('\n'),
    });
  }

  await loadingTask.destroy();
  return pagesText;
}

/**
 * Sample Generator: builds realistic multi-page Spanish PDFs in-memory so anyone
 * can test every tool in 1 click without needing local files.
 */
export async function createSamplePdf(variant = 0) {
  const doc = await PDFDocument.create();
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const regular = await doc.embedFont(StandardFonts.Helvetica);

  const decks = [
    {
      filename: 'Informe-Trimestral-Ejemplo.pdf',
      accent: rgb(0.898, 0.196, 0.176),
      pages: [
        {
          kicker: 'DOCUMENTO DE EJEMPLO · 01',
          title: 'Informe Trimestral de Producto',
          subtitle: 'Resumen ejecutivo de métricas, adopción y hoja de ruta Q4',
          bullets: [
            'Procesamiento 100% local en navegador con JavaScript y Canvas.',
            'Cero transferencias de archivos confidenciales a servidores externos.',
            'Documentos exportados 100% limpios y libres de marcas de agua.',
            'Arquitectura preparada para escalar a microservicios Docker.',
          ],
        },
        {
          kicker: 'SECCIÓN 02 · MÉTRICAS CLAVE',
          title: 'Rendimiento y Privacidad',
          subtitle: 'Comparativa de flujo cliente frente a procesamiento remoto',
          bullets: [
            'Tiempo medio de unión (5 archivos): 140 ms en cliente.',
            'Previsualización de miniaturas en tiempo real con PDF.js.',
            'Exportación de imágenes JPG y PNG de hasta 3x de resolución.',
            'Encadenamiento inmediato de herramientas sin volver a subir archivos.',
          ],
        },
        {
          kicker: 'SECCIÓN 03 · HOJA DE RUTA',
          title: 'Próximas Capacidades',
          subtitle: 'Plan de evolución hacia suite completa de documentos',
          bullets: [
            'Fase 1: Unir, Dividir, Organizar/Rotar e Imágenes <-> PDF.',
            'Fase 2: Compresión avanzada con Ghostscript y Office a PDF.',
            'Fase 3: Reconocimiento óptico de caracteres (OCR) y firma digital.',
          ],
        },
        {
          kicker: 'SECCIÓN 04 · ANEXO',
          title: 'Notas de Revisión Interna',
          subtitle: 'Página ideal para probar extracción, rotación o eliminación',
          bullets: [
            'Usa "Dividir PDF" para extraer únicamente esta página o un rango.',
            'Usa "Organizar y Rotar" para moverla al inicio o girarla 90 grados.',
            'Usa "PDF a JPG / PNG" para exportarla como imagen en alta calidad.',
          ],
        },
      ],
    },
    {
      filename: 'Anexo-Propuesta-Comercial.pdf',
      accent: rgb(0.145, 0.388, 0.922),
      pages: [
        {
          kicker: 'ANEXO COMERCIAL · 01',
          title: 'Propuesta de Implementación',
          subtitle: 'Segundo documento de ejemplo para combinar con Unir PDF',
          bullets: [
            'Alcance técnico del MVP cliente con despliegue estático.',
            'Costos de infraestructura iniciales cercanos a cero.',
            'Experiencia optimizada para escritorio y dispositivos móviles.',
          ],
        },
        {
          kicker: 'ANEXO COMERCIAL · 02',
          title: 'Cronograma Estimado',
          subtitle: 'Hitos de entrega semanal y validación con usuarios',
          bullets: [
            'Semana 1: Diseño de interfaz y herramientas base en cliente.',
            'Semana 2: Pruebas de rendimiento y optimización SEO por herramienta.',
            'Semana 3: Integración de backend opcional para compresión y Word.',
          ],
        },
      ],
    },
  ];

  const chosen = decks[variant % decks.length];

  chosen.pages.forEach((p, idx) => {
    const page = doc.addPage([595.28, 841.89]);
    const { width, height } = page.getSize();

    // Top accent bar
    page.drawRectangle({
      x: 0,
      y: height - 18,
      width,
      height: 18,
      color: chosen.accent,
    });

    // Subtle header card
    page.drawRectangle({
      x: 48,
      y: height - 210,
      width: width - 96,
      height: 150,
      color: rgb(0.97, 0.968, 0.957),
    });

    page.drawText(p.kicker, {
      x: 72,
      y: height - 96,
      size: 11,
      font: bold,
      color: chosen.accent,
    });

    page.drawText(p.title, {
      x: 72,
      y: height - 134,
      size: 24,
      font: bold,
      color: rgb(0.094, 0.094, 0.106),
    });

    page.drawText(p.subtitle, {
      x: 72,
      y: height - 166,
      size: 13,
      font: regular,
      color: rgb(0.32, 0.32, 0.36),
    });

    // Bullet points
    let cursorY = height - 270;
    p.bullets.forEach((line, bIdx) => {
      page.drawCircle({
        x: 64,
        y: cursorY + 4,
        size: 4,
        color: chosen.accent,
      });
      page.drawText(line, {
        x: 80,
        y: cursorY,
        size: 13,
        font: regular,
        color: rgb(0.18, 0.18, 0.2),
      });
      if (bIdx < p.bullets.length - 1) {
        page.drawLine({
          start: { x: 56, y: cursorY - 22 },
          end: { x: width - 56, y: cursorY - 22 },
          thickness: 0.6,
          color: rgb(0.89, 0.88, 0.86),
        });
      }
      cursorY -= 48;
    });

    // Decorative summary blocks
    page.drawRectangle({
      x: 48,
      y: 120,
      width: 235,
      height: 105,
      color: rgb(0.96, 0.96, 0.95),
    });
    page.drawText('MODO DE EJECUCIÓN', {
      x: 66,
      y: 194,
      size: 10,
      font: bold,
      color: rgb(0.45, 0.45, 0.48),
    });
    page.drawText('100% Navegador', {
      x: 66,
      y: 162,
      size: 18,
      font: bold,
      color: rgb(0.094, 0.094, 0.106),
    });
    page.drawText('Privacidad garantizada', {
      x: 66,
      y: 138,
      size: 11,
      font: regular,
      color: rgb(0.35, 0.35, 0.4),
    });

    page.drawRectangle({
      x: 312,
      y: 120,
      width: 235,
      height: 105,
      color: rgb(0.96, 0.96, 0.95),
    });
    page.drawText('PÁGINA DEL EJEMPLO', {
      x: 330,
      y: 194,
      size: 10,
      font: bold,
      color: rgb(0.45, 0.45, 0.48),
    });
    page.drawText(`0${idx + 1} / 0${chosen.pages.length}`, {
      x: 330,
      y: 162,
      size: 18,
      font: bold,
      color: chosen.accent,
    });
    page.drawText(chosen.filename, {
      x: 330,
      y: 138,
      size: 10,
      font: regular,
      color: rgb(0.35, 0.35, 0.4),
    });

    // Footer
    page.drawText(`ClaroPDF · Archivo de demostración`, {
      x: 48,
      y: 44,
      size: 10,
      font: regular,
      color: rgb(0.55, 0.55, 0.58),
    });
  });

  const bytes = await doc.save();
  return new File([bytes], chosen.filename, { type: 'application/pdf' });
}

/**
 * Generate crisp sample PNG images for testing "JPG / PNG a PDF" in 1 click.
 */
export async function createSampleImages() {
  const specs = [
    {
      name: 'portada-proyecto.png',
      bg: '#FAF3E8',
      accent: '#D97706',
      title: 'Portada de Proyecto',
      subtitle: 'Imagen de ejemplo 01 · 1200 × 900 px',
    },
    {
      name: 'resumen-visual.png',
      bg: '#EEF5FF',
      accent: '#2563EB',
      title: 'Resumen Visual',
      subtitle: 'Imagen de ejemplo 02 · 1200 × 900 px',
    },
  ];

  const files = [];
  for (const s of specs) {
    const canvas = document.createElement('canvas');
    canvas.width = 1200;
    canvas.height = 900;
    const ctx = canvas.getContext('2d');

    ctx.fillStyle = s.bg;
    ctx.fillRect(0, 0, 1200, 900);

    ctx.fillStyle = s.accent;
    ctx.fillRect(0, 0, 1200, 26);

    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(88, 110, 1024, 680);

    ctx.fillStyle = s.accent;
    ctx.fillRect(140, 180, 96, 12);

    ctx.fillStyle = '#18181B';
    ctx.font = 'bold 58px sans-serif';
    ctx.fillText(s.title, 140, 290);

    ctx.fillStyle = '#52525B';
    ctx.font = '28px sans-serif';
    ctx.fillText(s.subtitle, 140, 355);

    ctx.fillStyle = '#F1EFE9';
    ctx.fillRect(140, 440, 420, 260);
    ctx.fillRect(600, 440, 420, 260);

    ctx.fillStyle = s.accent;
    ctx.font = 'bold 34px sans-serif';
    ctx.fillText('ClaroPDF', 180, 560);
    ctx.fillStyle = '#52525B';
    ctx.font = '24px sans-serif';
    ctx.fillText('Conversión local sin pérdida', 180, 610);

    ctx.fillStyle = '#18181B';
    ctx.font = 'bold 34px sans-serif';
    ctx.fillText('Listo para PDF', 640, 560);
    ctx.fillStyle = '#52525B';
    ctx.font = '24px sans-serif';
    ctx.fillText('Ajusta tamaño y márgenes', 640, 610);

    const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/png'));
    files.push(new File([blob], s.name, { type: 'image/png' }));
  }

  return files;
}

/**
 * Generate a crisp image-only (scanned) Spanish PDF in-memory (no text layer)
 * so users can test Tesseract OCR in 1 click.
 */
export async function createSampleScannedPdf() {
  const canvas = document.createElement('canvas');
  canvas.width = 1240;
  canvas.height = 1754;
  const ctx = canvas.getContext('2d');

  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, 1240, 1754);

  ctx.fillStyle = '#E5322D';
  ctx.fillRect(0, 0, 1240, 24);

  ctx.fillStyle = '#18181B';
  ctx.font = 'bold 46px sans-serif';
  ctx.fillText('DOCUMENTO ESCANEADO DE EJEMPLO', 90, 130);

  ctx.fillStyle = '#52525B';
  ctx.font = '28px sans-serif';
  ctx.fillText('Solo imagen rasterizada (sin capa de texto seleccionable)', 90, 185);

  ctx.fillStyle = '#D4D1C8';
  ctx.fillRect(90, 225, 1060, 3);

  const rows = [
    ['Resumen del comprobante', true],
    ['Cliente: Estudio Digital Horizonte S.A.', false],
    ['Referencia: FAC-2026-0418', false],
    ['Fecha de emision: 10 de diciembre de 2026', false],
    ['', false],
    ['Detalle de conceptos', true],
    ['1. Digitalizacion de archivo historico - 450 paginas', false],
    ['2. Reconocimiento optico de caracteres (OCR) en espanol', false],
    ['3. Verificacion de integridad y entrega en formato PDF', false],
    ['', false],
    ['Prueba recomendada:', true],
    ['Ejecuta OCR aqui y luego abre el resultado en Extraer Texto', false],
    ['para comprobar que todo este contenido ahora es buscable.', false],
  ];

  let y = 300;
  for (const [line, bold] of rows) {
    if (line) {
      ctx.fillStyle = '#18181B';
      ctx.font = bold ? 'bold 32px sans-serif' : '28px sans-serif';
      ctx.fillText(line, 90, y);
    }
    y += bold ? 58 : 50;
  }

  const pngBlob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/png'));
  const doc = await PDFDocument.create();
  const img = await doc.embedPng(await pngBlob.arrayBuffer());
  const page = doc.addPage([595.28, 841.89]);
  page.drawImage(img, { x: 0, y: 0, width: 595.28, height: 841.89 });
  const bytes = await doc.save();
  return new File([bytes], 'Factura-Escaneada-Ejemplo.pdf', { type: 'application/pdf' });
}

/**
 * Crop PDF pages using normalized margin percentages (0..0.45).
 */
export async function cropPdf(file, options) {
  const {
    top = 0,
    right = 0,
    bottom = 0,
    left = 0,
    targetPage = 1,
    applyAllPages = true,
  } = options;

  const srcBytes = await file.arrayBuffer();
  const doc = await PDFDocument.load(srcBytes, { ignoreEncryption: true });
  const pages = doc.getPages();
  const indices = applyAllPages
    ? pages.map((_, i) => i)
    : [Math.min(Math.max(0, targetPage - 1), pages.length - 1)];

  for (const idx of indices) {
    const page = pages[idx];
    const { width, height } = page.getSize();
    const x = width * left;
    const y = height * bottom;
    const w = Math.max(40, width * (1 - left - right));
    const h = Math.max(40, height * (1 - top - bottom));
    page.setCropBox(x, y, w, h);
    page.setMediaBox(x, y, w, h);
  }

  const outBytes = await doc.save();
  const baseName = stripExtension(file.name);
  return {
    blob: new Blob([outBytes], { type: 'application/pdf' }),
    filename: `${baseName}-recortado.pdf`,
    isPdf: true,
    summary: applyAllPages
      ? `Márgenes recortados en las ${pages.length} páginas`
      : `Márgenes recortados en la página ${indices[0] + 1}`,
  };
}

/**
 * Permanently redact (censor) regions on PDF pages by burning solid black boxes
 * into rasterized page copies so underlying text cannot be copied or recovered.
 * redactionsByPage: Record<pageNumber (1-based), Array<{ x, y, w, h }>> (normalized 0..1 from top-left)
 */
export async function redactPdf(file, redactionsByPage) {
  const data = new Uint8Array(await file.arrayBuffer());
  const srcDoc = await PDFDocument.load(data, { ignoreEncryption: true });
  const outDoc = await PDFDocument.create();

  const loadingTask = pdfjsLib.getDocument({ data: data.slice() });
  const pdfJsDoc = await loadingTask.promise;
  let redactedPages = 0;
  let totalBoxes = 0;

  for (let pageNum = 1; pageNum <= pdfJsDoc.numPages; pageNum++) {
    const boxes = redactionsByPage[pageNum] || [];
    if (!boxes.length) {
      const [copied] = await outDoc.copyPages(srcDoc, [pageNum - 1]);
      outDoc.addPage(copied);
      continue;
    }

    redactedPages++;
    totalBoxes += boxes.length;

    const page = await pdfJsDoc.getPage(pageNum);
    const baseVp = page.getViewport({ scale: 1 });
    const renderVp = page.getViewport({ scale: 2 });

    const canvas = document.createElement('canvas');
    canvas.width = Math.round(renderVp.width);
    canvas.height = Math.round(renderVp.height);
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    await page.render({ canvasContext: ctx, viewport: renderVp }).promise;

    // Burn permanent opaque black rectangles over sensitive regions
    ctx.fillStyle = '#09090b';
    for (const b of boxes) {
      ctx.fillRect(
        b.x * canvas.width,
        b.y * canvas.height,
        b.w * canvas.width,
        b.h * canvas.height
      );
    }

    const pngBlob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/png'));
    const embedded = await outDoc.embedPng(await pngBlob.arrayBuffer());
    const outPage = outDoc.addPage([baseVp.width, baseVp.height]);
    outPage.drawImage(embedded, { x: 0, y: 0, width: baseVp.width, height: baseVp.height });
  }

  await loadingTask.destroy();
  const outBytes = await outDoc.save();
  const baseName = stripExtension(file.name);
  return {
    blob: new Blob([outBytes], { type: 'application/pdf' }),
    filename: `${baseName}-censurado.pdf`,
    isPdf: true,
    summary: `${totalBoxes} ${totalBoxes === 1 ? 'zona censurada' : 'zonas censuradas'} permanentemente en ${redactedPages} ${redactedPages === 1 ? 'página' : 'páginas'}`,
  };
}

/**
 * Stamp text notes and highlight/shape rectangles onto PDF pages (Edit PDF).
 * annotations: Array<{ pageNumber (1-based), type: 'text'|'highlight'|'box', x, y, w?, h?, text?, fontSize?, colorHex }>
 */
export async function editPdfAnnotations(file, annotations) {
  if (!annotations.length) {
    throw new Error('Añade al menos un texto o anotación sobre el documento.');
  }

  const hexToRgb = (hex) => {
    const clean = (hex || '#18181b').replace('#', '');
    const r = parseInt(clean.substring(0, 2), 16) / 255;
    const g = parseInt(clean.substring(2, 4), 16) / 255;
    const b = parseInt(clean.substring(4, 6), 16) / 255;
    return rgb(r, g, b);
  };

  const srcBytes = await file.arrayBuffer();
  const doc = await PDFDocument.load(srcBytes, { ignoreEncryption: true });
  const font = await doc.embedFont(StandardFonts.HelveticaBold);
  const pages = doc.getPages();

  for (const ann of annotations) {
    const page = pages[ann.pageNumber - 1];
    if (!page) continue;
    const { width, height } = page.getSize();
    const color = hexToRgb(ann.colorHex);

    if (ann.type === 'text' && ann.text) {
      const size = ann.fontSize || 16;
      const x = ann.x * width;
      const y = Math.max(12, height - ann.y * height - size);
      page.drawText(ann.text, { x, y, size, font, color });
    } else if (ann.type === 'highlight' || ann.type === 'box') {
      const rw = (ann.w || 0.25) * width;
      const rh = (ann.h || 0.05) * height;
      const rx = ann.x * width;
      const ry = Math.max(0, height - ann.y * height - rh);
      page.drawRectangle({
        x: rx,
        y: ry,
        width: rw,
        height: rh,
        color,
        opacity: ann.type === 'highlight' ? 0.32 : 1,
        borderColor: ann.type === 'box' ? rgb(0.1, 0.1, 0.12) : undefined,
        borderWidth: ann.type === 'box' ? 1 : 0,
      });
    }
  }

  const outBytes = await doc.save();
  const baseName = stripExtension(file.name);
  return {
    blob: new Blob([outBytes], { type: 'application/pdf' }),
    filename: `${baseName}-editado.pdf`,
    isPdf: true,
    summary: `${annotations.length} ${annotations.length === 1 ? 'anotación aplicada' : 'anotaciones aplicadas'} al documento`,
  };
}

/**
 * Generate a crisp image-only scanned PDF containing a tabular invoice/budget
 * (ZERO selectable text) for testing Scanned PDF -> Excel (OCR).
 */
export async function createSampleScannedTablePdf() {
  const canvas = document.createElement('canvas');
  canvas.width = 1400;
  canvas.height = 1100;
  const ctx = canvas.getContext('2d');

  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, 1400, 1100);

  ctx.fillStyle = '#15803D';
  ctx.fillRect(0, 0, 1400, 22);

  ctx.fillStyle = '#18181B';
  ctx.font = 'bold 42px sans-serif';
  ctx.fillText('TABLA ESCANEADA DE INVENTARIO (SOLO IMAGEN)', 70, 110);

  ctx.fillStyle = '#52525B';
  ctx.font = '24px sans-serif';
  ctx.fillText('PDF rasterizado sin capa de texto · Ideal para probar OCR a Excel', 70, 155);

  const cols = [70, 250, 720, 930, 1140, 1330];
  const headers = ['Codigo', 'Producto', 'Cantidad', 'Precio', 'Subtotal'];
  const rows = [
    ['INV-001', 'Monitor LED 27 Pulgadas', '4', '280.00', '1120.00'],
    ['INV-002', 'Teclado Mecanico USB', '10', '65.00', '650.00'],
    ['INV-003', 'Mouse Inalambrico Pro', '12', '32.50', '390.00'],
    ['INV-004', 'Silla Ergonomica Oficina', '6', '210.00', '1260.00'],
    ['INV-005', 'Dock USB-C Multipuerto', '5', '88.00', '440.00'],
    ['TOTAL', 'Resumen General', '37', '-', '3860.00'],
  ];

  const startY = 220;
  const rowH = 88;
  const totalRows = rows.length + 1;

  // Header background
  ctx.fillStyle = '#EDF9F1';
  ctx.fillRect(cols[0], startY, cols[5] - cols[0], rowH);

  // Draw outer & inner grid lines so both find_tables and word clustering read crisp columns
  ctx.strokeStyle = '#3F3F46';
  ctx.lineWidth = 2;
  for (let r = 0; r <= totalRows; r++) {
    const y = startY + r * rowH;
    ctx.beginPath();
    ctx.moveTo(cols[0], y);
    ctx.lineTo(cols[5], y);
    ctx.stroke();
  }
  for (let c = 0; c < cols.length; c++) {
    ctx.beginPath();
    ctx.moveTo(cols[c], startY);
    ctx.lineTo(cols[c], startY + totalRows * rowH);
    ctx.stroke();
  }

  // Draw header text
  ctx.fillStyle = '#18181B';
  ctx.font = 'bold 28px sans-serif';
  headers.forEach((h, i) => {
    ctx.fillText(h, cols[i] + 18, startY + 54);
  });

  // Draw data rows
  rows.forEach((row, rIdx) => {
    const y = startY + (rIdx + 1) * rowH + 54;
    ctx.font = rIdx === rows.length - 1 ? 'bold 26px sans-serif' : '26px sans-serif';
    row.forEach((val, cIdx) => {
      ctx.fillText(val, cols[cIdx] + 18, y);
    });
  });

  const pngBlob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/png'));
  const doc = await PDFDocument.create();
  const img = await doc.embedPng(await pngBlob.arrayBuffer());
  const page = doc.addPage([841.89, 595.28]);
  page.drawImage(img, { x: 24, y: 20, width: 793, height: 555 });
  const bytes = await doc.save();
  return new File([bytes], 'Tabla-Escaneada-Ejemplo.pdf', { type: 'application/pdf' });
}

/**
 * Nitro Pro: Add professional Header & Footer (6 slots with {pagina}, {total}, {fecha} tokens).
 */
export async function headerFooterPdf(file, options) {
  const {
    headerLeft = '',
    headerCenter = '',
    headerRight = '',
    footerLeft = '',
    footerCenter = '',
    footerRight = '',
    fontSize = 10,
    skipFirstPage = false,
  } = options;

  const hasAny = [headerLeft, headerCenter, headerRight, footerLeft, footerCenter, footerRight].some(
    (s) => s.trim()
  );
  if (!hasAny) {
    throw new Error('Escribe al menos un campo de encabezado o pie de página.');
  }

  const today = new Date().toLocaleDateString('es-ES');
  const srcBytes = await file.arrayBuffer();
  const doc = await PDFDocument.load(srcBytes, { ignoreEncryption: true });
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const pages = doc.getPages();
  const total = pages.length;

  const resolveTokens = (raw, pageNum) =>
    raw
      .replace(/\{pagina\}/gi, String(pageNum))
      .replace(/\{total\}/gi, String(total))
      .replace(/\{fecha\}/gi, today)
      .trim();

  let count = 0;
  pages.forEach((page, idx) => {
    if (skipFirstPage && idx === 0) return;
    count++;
    const pageNum = idx + 1;
    const { width, height } = page.getSize();
    const marginX = 36;
    const topY = height - fontSize - 22;
    const botY = 20;
    const color = rgb(0.28, 0.28, 0.32);

    const drawSlot = (text, align, y) => {
      const val = resolveTokens(text, pageNum);
      if (!val) return;
      const w = font.widthOfTextAtSize(val, fontSize);
      let x = marginX;
      if (align === 'center') x = (width - w) / 2;
      if (align === 'right') x = Math.max(marginX, width - w - marginX);
      page.drawText(val, { x, y, size: fontSize, font, color });
    };

    drawSlot(headerLeft, 'left', topY);
    drawSlot(headerCenter, 'center', topY);
    drawSlot(headerRight, 'right', topY);
    drawSlot(footerLeft, 'left', botY);
    drawSlot(footerCenter, 'center', botY);
    drawSlot(footerRight, 'right', botY);
  });

  const outBytes = await doc.save();
  const baseName = stripExtension(file.name);
  return {
    blob: new Blob([outBytes], { type: 'application/pdf' }),
    filename: `${baseName}-encabezado-pie.pdf`,
    isPdf: true,
    summary: `Encabezado y pie aplicados en ${count} ${count === 1 ? 'página' : 'páginas'}`,
  };
}

/**
 * Nitro Pro: Legal / Archival Bates Numbering (e.g. EXP-2026-00001).
 */
export async function batesNumberPdf(file, options) {
  const {
    prefix = 'EXP-2026-',
    suffix = '',
    digits = 5,
    startNumber = 1,
    position = 'bottom-right',
    fontSize = 11,
  } = options;

  const srcBytes = await file.arrayBuffer();
  const doc = await PDFDocument.load(srcBytes, { ignoreEncryption: true });
  const font = await doc.embedFont(StandardFonts.CourierBold);
  const pages = doc.getPages();

  pages.forEach((page, idx) => {
    const seq = String(startNumber + idx).padStart(Math.max(1, digits), '0');
    const code = `${prefix}${seq}${suffix}`;
    const { width, height } = page.getSize();
    const w = font.widthOfTextAtSize(code, fontSize);
    const marginX = 34;
    const marginY = 22;

    let x = marginX;
    if (position.endsWith('center')) x = (width - w) / 2;
    if (position.endsWith('right')) x = Math.max(marginX, width - w - marginX);
    const y = position.startsWith('top') ? height - fontSize - marginY : marginY;

    page.drawText(code, {
      x,
      y,
      size: fontSize,
      font,
      color: rgb(0.15, 0.15, 0.18),
    });
  });

  const lastCode = `${prefix}${String(startNumber + pages.length - 1).padStart(Math.max(1, digits), '0')}${suffix}`;
  const firstCode = `${prefix}${String(startNumber).padStart(Math.max(1, digits), '0')}${suffix}`;
  const outBytes = await doc.save();
  const baseName = stripExtension(file.name);
  return {
    blob: new Blob([outBytes], { type: 'application/pdf' }),
    filename: `${baseName}-bates.pdf`,
    isPdf: true,
    summary: `Numeración Bates estampada (${firstCode} → ${lastCode})`,
  };
}

/**
 * Nitro Pro: Inspect & Edit / Anonymize PDF Document Properties (Metadata).
 */
export async function inspectPdfMetadata(file) {
  const bytes = await file.arrayBuffer();
  const doc = await PDFDocument.load(bytes, { ignoreEncryption: true });
  return {
    pageCount: doc.getPageCount(),
    title: doc.getTitle() || '',
    author: doc.getAuthor() || '',
    subject: doc.getSubject() || '',
    keywords: doc.getKeywords() || '',
    creator: doc.getCreator() || '',
    producer: doc.getProducer() || '',
  };
}

export async function updatePdfMetadata(file, meta) {
  const bytes = await file.arrayBuffer();
  const doc = await PDFDocument.load(bytes, { ignoreEncryption: true });
  doc.setTitle(meta.title || '');
  doc.setAuthor(meta.author || '');
  doc.setSubject(meta.subject || '');
  doc.setKeywords(
    (meta.keywords || '')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean)
  );
  doc.setCreator(meta.creator || '');
  doc.setProducer(meta.producer || '');

  const outBytes = await doc.save();
  const baseName = stripExtension(file.name);
  const cleared = !meta.title && !meta.author && !meta.subject && !meta.keywords;
  return {
    blob: new Blob([outBytes], { type: 'application/pdf' }),
    filename: `${baseName}-metadatos.pdf`,
    isPdf: true,
    summary: cleared
      ? 'Todos los metadatos personales fueron eliminados (PDF anonimizado)'
      : 'Propiedades y metadatos del documento actualizados correctamente',
  };
}

/**
 * Nitro Pro: Multiple Pages per Sheet (N-up: 2-up or 4-up) for handouts/printing.
 */
export async function nupPdf(file, options) {
  const { pagesPerSheet = 2, pageSize = 'a4', drawBorder = true } = options;
  const srcBytes = await file.arrayBuffer();
  const srcDoc = await PDFDocument.load(srcBytes, { ignoreEncryption: true });
  const outDoc = await PDFDocument.create();

  const baseDims = pageSize === 'letter' ? [612, 792] : [595.28, 841.89];
  // 2-up uses landscape sheet; 4-up uses portrait 2x2 grid
  const sheetW = pagesPerSheet === 2 ? baseDims[1] : baseDims[0];
  const sheetH = pagesPerSheet === 2 ? baseDims[0] : baseDims[1];
  const cols = 2;
  const rows = pagesPerSheet === 4 ? 2 : 1;
  const margin = 24;
  const gap = 14;
  const cellW = (sheetW - margin * 2 - gap * (cols - 1)) / cols;
  const cellH = (sheetH - margin * 2 - gap * (rows - 1)) / rows;

  const srcPages = srcDoc.getPages();
  const embeddedPages = await outDoc.embedPages(srcPages);

  for (let i = 0; i < embeddedPages.length; i += pagesPerSheet) {
    const outPage = outDoc.addPage([sheetW, sheetH]);
    for (let slot = 0; slot < pagesPerSheet && i + slot < embeddedPages.length; slot++) {
      const emb = embeddedPages[i + slot];
      const col = slot % cols;
      const row = Math.floor(slot / cols);

      const boxX = margin + col * (cellW + gap);
      const boxY = sheetH - margin - (row + 1) * cellH - row * gap;

      const scale = Math.min(cellW / emb.width, cellH / emb.height);
      const drawW = emb.width * scale;
      const drawH = emb.height * scale;
      const x = boxX + (cellW - drawW) / 2;
      const y = boxY + (cellH - drawH) / 2;

      outPage.drawPage(emb, { x, y, width: drawW, height: drawH });
      if (drawBorder) {
        outPage.drawRectangle({
          x,
          y,
          width: drawW,
          height: drawH,
          borderColor: rgb(0.78, 0.78, 0.8),
          borderWidth: 0.75,
        });
      }
    }
  }

  const outBytes = await outDoc.save();
  const baseName = stripExtension(file.name);
  const outCount = outDoc.getPageCount();
  return {
    blob: new Blob([outBytes], { type: 'application/pdf' }),
    filename: `${baseName}-${pagesPerSheet}en1.pdf`,
    isPdf: true,
    summary: `${srcPages.length} páginas agrupadas en ${outCount} ${outCount === 1 ? 'hoja' : 'hojas'} (${pagesPerSheet} por hoja)`,
  };
}

/**
 * Nitro Pro: Flatten PDF (lock form fields + optionally rasterize annotations/signatures permanently).
 */
export async function flattenPdf(file, { fullVisualFlatten = true } = {}) {
  const baseName = stripExtension(file.name);
  if (!fullVisualFlatten) {
    const bytes = await file.arrayBuffer();
    const doc = await PDFDocument.load(bytes, { ignoreEncryption: true });
    try {
      doc.getForm().flatten();
    } catch {
      // No interactive AcroForm fields — still save clean
    }
    const outBytes = await doc.save();
    return {
      blob: new Blob([outBytes], { type: 'application/pdf' }),
      filename: `${baseName}-aplanado.pdf`,
      isPdf: true,
      summary: 'Campos de formulario aplanados y bloqueados contra edición',
    };
  }

  // Full visual flatten: burns every layer (forms, annotations, signatures) into immutable pages
  const data = new Uint8Array(await file.arrayBuffer());
  const loadingTask = pdfjsLib.getDocument({ data });
  const pdf = await loadingTask.promise;
  const outDoc = await PDFDocument.create();

  for (let i = 1; i <= pdf.numPages; i++) {
    const page = await pdf.getPage(i);
    const baseVp = page.getViewport({ scale: 1 });
    const vp = page.getViewport({ scale: 2 });
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(vp.width);
    canvas.height = Math.round(vp.height);
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    await page.render({ canvasContext: ctx, viewport: vp }).promise;
    const jpgBlob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.92));
    const embedded = await outDoc.embedJpg(await jpgBlob.arrayBuffer());
    const outPage = outDoc.addPage([baseVp.width, baseVp.height]);
    outPage.drawImage(embedded, { x: 0, y: 0, width: baseVp.width, height: baseVp.height });
  }

  await loadingTask.destroy();
  const outBytes = await outDoc.save();
  return {
    blob: new Blob([outBytes], { type: 'application/pdf' }),
    filename: `${baseName}-aplanado.pdf`,
    isPdf: true,
    summary: `Todas las capas, firmas y formularios quedaron aplanados permanentemente (${outDoc.getPageCount()} págs.)`,
  };
}

/**
 * Nitro Pro: Create a brand-new PDF document from scratch (text document or ruled/grid/blank notebook).
 */
export async function createPdfFromScratch(options) {
  const {
    mode = 'document', // 'document' | 'blank' | 'lined' | 'grid'
    title = 'Documento Nuevo',
    body = '',
    pageCount = 1,
    pageSize = 'a4',
  } = options;

  const doc = await PDFDocument.create();
  const [w, h] = pageSize === 'letter' ? [612, 792] : [595.28, 841.89];

  if (mode !== 'document') {
    const count = Math.min(50, Math.max(1, parseInt(pageCount, 10) || 1));
    for (let p = 0; p < count; p++) {
      const page = doc.addPage([w, h]);
      if (mode === 'lined') {
        for (let y = h - 72; y >= 54; y -= 24) {
          page.drawLine({
            start: { x: 54, y },
            end: { x: w - 54, y },
            thickness: 0.6,
            color: rgb(0.82, 0.85, 0.9),
          });
        }
      } else if (mode === 'grid') {
        for (let y = h - 48; y >= 48; y -= 20) {
          page.drawLine({
            start: { x: 48, y },
            end: { x: w - 48, y },
            thickness: 0.45,
            color: rgb(0.86, 0.88, 0.92),
          });
        }
        for (let x = 48; x <= w - 48; x += 20) {
          page.drawLine({
            start: { x, y: 48 },
            end: { x, y: h - 48 },
            thickness: 0.45,
            color: rgb(0.86, 0.88, 0.92),
          });
        }
      }
    }
    const outBytes = await doc.save();
    return {
      blob: new Blob([outBytes], { type: 'application/pdf' }),
      filename: `cuaderno-${mode}.pdf`,
      isPdf: true,
      summary: `PDF creado desde cero con ${count} ${count === 1 ? 'hoja' : 'hojas'} (${mode})`,
    };
  }

  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const regular = await doc.embedFont(StandardFonts.Helvetica);
  const margin = 56;
  const maxWidth = w - margin * 2;
  const fontSize = 12;
  const lineHeight = 19;

  let page = doc.addPage([w, h]);
  let cursorY = h - margin;

  if (title.trim()) {
    page.drawText(title.trim(), {
      x: margin,
      y: cursorY - 22,
      size: 22,
      font: bold,
      color: rgb(0.09, 0.09, 0.11),
    });
    cursorY -= 44;
    page.drawLine({
      start: { x: margin, y: cursorY },
      end: { x: w - margin, y: cursorY },
      thickness: 1,
      color: rgb(0.88, 0.87, 0.84),
    });
    cursorY -= 26;
  }

  const paragraphs = (body || '').split('\n');
  for (const para of paragraphs) {
    if (!para.trim()) {
      cursorY -= lineHeight * 0.7;
      continue;
    }
    const words = para.split(/\s+/);
    let line = '';
    for (const word of words) {
      const testLine = line ? `${line} ${word}` : word;
      if (regular.widthOfTextAtSize(testLine, fontSize) > maxWidth && line) {
        if (cursorY < margin + lineHeight) {
          page = doc.addPage([w, h]);
          cursorY = h - margin;
        }
        page.drawText(line, { x: margin, y: cursorY, size: fontSize, font: regular, color: rgb(0.15, 0.15, 0.18) });
        cursorY -= lineHeight;
        line = word;
      } else {
        line = testLine;
      }
    }
    if (line) {
      if (cursorY < margin + lineHeight) {
        page = doc.addPage([w, h]);
        cursorY = h - margin;
      }
      page.drawText(line, { x: margin, y: cursorY, size: fontSize, font: regular, color: rgb(0.15, 0.15, 0.18) });
      cursorY -= lineHeight;
    }
  }

  const outBytes = await doc.save();
  const slug = (title || 'documento').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'documento';
  return {
    blob: new Blob([outBytes], { type: 'application/pdf' }),
    filename: `${slug}.pdf`,
    isPdf: true,
    summary: `PDF creado desde cero (${doc.getPageCount()} ${doc.getPageCount() === 1 ? 'página' : 'páginas'})`,
  };
}

/**
 * Extract rendered pages + clickable, editable text blocks with exact PDF & normalized
 * coordinates plus auto-sampled background color for seamless inline PDF text editing.
 */
export async function extractEditableTextBlocks(file, { targetWidth = 580 } = {}) {
  const data = new Uint8Array(await file.arrayBuffer());
  const loadingTask = pdfjsLib.getDocument({ data });
  const pdf = await loadingTask.promise;
  const pages = [];

  const sampleBgColor = (ctx, cw, ch, left, top, width, height) => {
    const px = Math.max(0, Math.min(cw - 1, Math.round(left * cw)));
    const py = Math.max(0, Math.min(ch - 1, Math.round(top * ch)));
    const pw = Math.max(1, Math.round(width * cw));
    const ph = Math.max(1, Math.round(height * ch));

    const pts = [
      [Math.max(0, px - 2), Math.max(0, py - 2)],
      [Math.min(cw - 1, px + pw + 2), Math.max(0, py - 2)],
      [Math.max(0, px - 2), Math.min(ch - 1, py + ph + 2)],
      [Math.min(cw - 1, px + pw + 2), Math.min(ch - 1, py + ph + 2)],
    ];

    let best = [255, 255, 255];
    let bestLum = -1;
    for (const [sx, sy] of pts) {
      const pixel = ctx.getImageData(sx, sy, 1, 1).data;
      const lum = pixel[0] * 0.299 + pixel[1] * 0.587 + pixel[2] * 0.114;
      if (lum > bestLum) {
        bestLum = lum;
        best = [pixel[0], pixel[1], pixel[2]];
      }
    }
    const [r, g, b] = best;
    const hex = `#${[r, g, b].map((v) => v.toString(16).padStart(2, '0')).join('')}`;
    return { r: r / 255, g: g / 255, b: b / 255, hex };
  };

  const sampleInkColor = (ctx, cw, ch, left, top, width, height, bg) => {
    const px = Math.max(0, Math.min(cw - 1, Math.round(left * cw)));
    const py = Math.max(0, Math.min(ch - 1, Math.round(top * ch)));
    const pw = Math.max(1, Math.min(cw - px, Math.round(width * cw)));
    const ph = Math.max(1, Math.min(ch - py, Math.round(height * ch)));

    const bgR = Math.round((bg?.r ?? 1) * 255);
    const bgG = Math.round((bg?.g ?? 1) * 255);
    const bgB = Math.round((bg?.b ?? 1) * 255);

    try {
      const img = ctx.getImageData(px, py, pw, ph).data;
      let bestDist = 0;
      let bestRgb = [0, 0, 0];
      const step = Math.max(1, Math.floor((pw * ph) / 900));
      for (let i = 0; i < img.length; i += 4 * step) {
        const r = img[i];
        const g = img[i + 1];
        const b = img[i + 2];
        const dist = Math.abs(r - bgR) + Math.abs(g - bgG) + Math.abs(b - bgB);
        if (dist > bestDist) {
          bestDist = dist;
          bestRgb = [r, g, b];
        }
      }
      if (bestDist < 45) return '#000000';
      const [r, g, b] = bestRgb;
      // Snap near-black text cleanly to pure black so it matches Word/Office PDFs
      if (r < 55 && g < 55 && b < 55) return '#000000';
      return `#${[r, g, b].map((v) => v.toString(16).padStart(2, '0')).join('')}`;
    } catch {
      return '#000000';
    }
  };

  const resolveFontInfo = (item, textContent, page) => {
    const styleObj = textContent.styles?.[item.fontName] || {};
    let realFontName = item.fontName || '';
    let objBold = false;
    let objItalic = false;

    try {
      if (page.commonObjs && page.commonObjs.has(item.fontName)) {
        const fObj = page.commonObjs.get(item.fontName);
        if (fObj?.name) realFontName = String(fObj.name);
        if (fObj?.bold) objBold = true;
        if (fObj?.italic) objItalic = true;
      }
    } catch {
      // ignore unresolved font objects
    }

    const cleanName = realFontName.replace(/^[A-Z]{6}\+/, '');
    const styleFam = String(styleObj.fontFamily || '');
    const isBold =
      objBold ||
      /bold|black|heavy|demi|semi|extrabold|ultrabold|[-,_ ]bd\b|[-,_ ]b\b/i.test(cleanName);
    const isItalic =
      objItalic || /italic|oblique|slant|[-,_ ]it\b|[-,_ ]i\b/i.test(cleanName);

    let fontFamily = 'sans';
    if (
      /courier|consolas|mono|menlo|fixed|lucida\s*console/i.test(cleanName) ||
      /monospace/i.test(styleFam)
    ) {
      fontFamily = 'mono';
    } else if (
      (/times|georgia|garamond|cambria|palatino|book\s*antiqua|century|serif/i.test(cleanName) &&
        !/sans/i.test(cleanName)) ||
      styleFam.trim().toLowerCase() === 'serif'
    ) {
      fontFamily = 'serif';
    }

    return { realFontName: cleanName || 'Helvetica', isBold, isItalic, fontFamily };
  };

  for (let pageNum = 1; pageNum <= pdf.numPages; pageNum++) {
    const page = await pdf.getPage(pageNum);
    const baseVp = page.getViewport({ scale: 1 });
    const scale = Math.min(targetWidth / baseVp.width, 1.8);
    const vp = page.getViewport({ scale });

    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(vp.width));
    canvas.height = Math.max(1, Math.round(vp.height));
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    await page.render({ canvasContext: ctx, viewport: vp }).promise;
    const thumbnail = canvas.toDataURL('image/jpeg', 0.88);

    const textContent = await page.getTextContent();
    const rawItems = [];

    for (const item of textContent.items) {
      if (!('str' in item) || !item.str || !item.str.trim()) continue;
      const tx = item.transform; // [a, b, c, d, e, f]
      const fontSize = Math.max(
        5.5,
        Math.hypot(tx[2], tx[3]) || Math.hypot(tx[0], tx[1]) || item.height || 12
      );
      const pdfX = tx[4];
      const pdfY = tx[5];
      const pdfW = Math.max(item.width || fontSize * item.str.length * 0.52, 3);
      const pdfH = Math.max(item.height || fontSize, fontSize);
      const fontInfo = resolveFontInfo(item, textContent, page);

      rawItems.push({
        str: item.str,
        pdfX,
        pdfY,
        pdfW,
        pdfH,
        fontSize,
        ...fontInfo,
      });
    }

    // Sort top-to-bottom in PDF coordinates, then left-to-right on the same baseline
    rawItems.sort((a, b) => {
      if (Math.abs(a.pdfY - b.pdfY) > Math.max(a.fontSize, b.fontSize) * 0.42) {
        return b.pdfY - a.pdfY;
      }
      return a.pdfX - b.pdfX;
    });

    // Group adjacent spans ONLY when they share the same baseline AND typography style
    // (preserves inline bold/italic runs like bold amounts inside regular paragraphs)
    const grouped = [];
    for (const span of rawItems) {
      const prev = grouped[grouped.length - 1];
      const sameLine =
        prev &&
        Math.abs(span.pdfY - prev.pdfY) <= Math.max(span.fontSize, prev.fontSize) * 0.38 &&
        span.pdfX - (prev.pdfX + prev.pdfW) <= Math.max(span.fontSize, prev.fontSize) * 1.5 &&
        span.pdfX >= prev.pdfX - 3;
      const sameStyle =
        prev &&
        span.isBold === prev.isBold &&
        span.isItalic === prev.isItalic &&
        span.fontFamily === prev.fontFamily &&
        Math.abs(span.fontSize - prev.fontSize) <= 0.6;

      if (sameLine && sameStyle) {
        const gap = span.pdfX - (prev.pdfX + prev.pdfW);
        const needsSpace =
          gap > span.fontSize * 0.14 && !prev.str.endsWith(' ') && !span.str.startsWith(' ');
        prev.str = prev.str + (needsSpace ? ' ' : '') + span.str;
        prev.pdfW = Math.max(prev.pdfW, span.pdfX + span.pdfW - prev.pdfX);
        prev.pdfH = Math.max(prev.pdfH, span.pdfH);
      } else {
        grouped.push({ ...span });
      }
    }

    // Detect dominant right text margin of multi-word body lines to preserve justification
    const bodyRightEdges = grouped
      .filter((g) => g.str.trim().split(/\s+/).length >= 5 && g.pdfW >= baseVp.width * 0.52)
      .map((g) => g.pdfX + g.pdfW)
      .sort((a, b) => a - b);
    const pageRightMargin = bodyRightEdges.length
      ? bodyRightEdges[Math.min(bodyRightEdges.length - 1, Math.floor(bodyRightEdges.length * 0.9))]
      : null;

    const blocks = grouped.map((b, idx) => {
      // Compute neighbor clamps in PDF user space so editing never clips adjacent lines/spans
      let maxTopPdf = null;
      let minBottomPdf = null;
      let maxRightPdf = null;

      for (let j = 0; j < grouped.length; j++) {
        if (j === idx) continue;
        const other = grouped[j];
        const horizOverlap = other.pdfX < b.pdfX + b.pdfW + 3 && other.pdfX + other.pdfW > b.pdfX - 3;

        if (horizOverlap) {
          if (other.pdfY > b.pdfY + b.fontSize * 0.4) {
            const limitTop = other.pdfY - other.fontSize * 0.24;
            if (maxTopPdf === null || limitTop < maxTopPdf) maxTopPdf = limitTop;
          } else if (other.pdfY < b.pdfY - b.fontSize * 0.4) {
            const limitBot = other.pdfY + other.fontSize * 0.86;
            if (minBottomPdf === null || limitBot > minBottomPdf) minBottomPdf = limitBot;
          }
        }

        if (
          Math.abs(other.pdfY - b.pdfY) <= Math.max(b.fontSize, other.fontSize) * 0.4 &&
          other.pdfX >= b.pdfX + b.pdfW - 2
        ) {
          const limitRight = other.pdfX - 0.6;
          if (maxRightPdf === null || limitRight < maxRightPdf) maxRightPdf = limitRight;
        }
      }

      const [vpX, vpY] = baseVp.convertToViewportPoint(b.pdfX, b.pdfY);
      const minTopVp = maxTopPdf !== null ? baseVp.convertToViewportPoint(b.pdfX, maxTopPdf)[1] : null;
      const maxBottomVp =
        minBottomPdf !== null ? baseVp.convertToViewportPoint(b.pdfX, minBottomPdf)[1] : null;
      const maxRightVp =
        maxRightPdf !== null ? baseVp.convertToViewportPoint(maxRightPdf, b.pdfY)[0] : null;

      const padH = b.fontSize * 0.22;
      const topVp = Math.max(0, vpY - b.fontSize * 0.86);
      const botVp = Math.min(baseVp.height, vpY + padH);
      const left = Math.max(0, vpX / baseVp.width);
      const top = Math.max(0, topVp / baseVp.height);
      const width = Math.min(1 - left, b.pdfW / baseVp.width);
      const height = Math.min(1 - top, (botVp - topVp) / baseVp.height);
      const bgColor = sampleBgColor(ctx, canvas.width, canvas.height, left, top, width, height);
      const colorHex = sampleInkColor(ctx, canvas.width, canvas.height, left, top, width, height, bgColor);

      const wordCount = b.str.trim().split(/\s+/).length;
      const isJustified = Boolean(
        pageRightMargin !== null &&
          maxRightPdf === null &&
          wordCount >= 5 &&
          b.pdfW >= baseVp.width * 0.52 &&
          Math.abs(b.pdfX + b.pdfW - pageRightMargin) <= 9
      );

      return {
        id: `p${pageNum}-b${idx}`,
        pageNumber: pageNum,
        originalText: b.str,
        text: b.str,
        pdfX: b.pdfX,
        pdfY: b.pdfY,
        pdfW: b.pdfW,
        pdfH: b.pdfH,
        vpX,
        vpY,
        minBottomPdf,
        maxTopPdf,
        maxRightPdf,
        minTopVp,
        maxBottomVp,
        maxRightVp,
        fontSize: Math.round(b.fontSize * 10) / 10,
        realFontName: b.realFontName,
        fontFamily: b.fontFamily,
        isBold: b.isBold,
        isItalic: b.isItalic,
        isJustified,
        left,
        top,
        width,
        height,
        bgColor,
        originalColorHex: colorHex,
        colorHex,
        deleted: false,
      };
    });

    pages.push({
      pageNumber: pageNum,
      width: baseVp.width,
      height: baseVp.height,
      thumbnail,
      blocks,
    });
  }

  await loadingTask.destroy();
  return pages;
}

/**
 * Save inline PDF edits in-browser: uses tight neighbor-clamped background fills in pass 1
 * and calibrated vector typography (Sans/Serif/Mono × Regular/Bold/Italic) in pass 2.
 */
export async function saveEditedPdf(file, { textEdits = [], annotations = [] }) {
  if (!textEdits.length && !annotations.length) {
    throw new Error('Edita algún texto existente o añade una anotación antes de guardar.');
  }

  const hexToRgb = (hex) => {
    const clean = (hex || '#000000').replace('#', '');
    const r = parseInt(clean.substring(0, 2), 16) / 255;
    const g = parseInt(clean.substring(2, 4), 16) / 255;
    const b = parseInt(clean.substring(4, 6), 16) / 255;
    return rgb(Number.isFinite(r) ? r : 0, Number.isFinite(g) ? g : 0, Number.isFinite(b) ? b : 0);
  };

  const srcBytes = await file.arrayBuffer();
  const doc = await PDFDocument.load(srcBytes, { ignoreEncryption: true });
  const fontCache = {};
  const getFont = async (family = 'sans', isBold = false, isItalic = false) => {
    const key = `${family}-${isBold ? 'b' : 'r'}-${isItalic ? 'i' : 'n'}`;
    if (fontCache[key]) return fontCache[key];
    const table = {
      sans: {
        rn: StandardFonts.Helvetica,
        bn: StandardFonts.HelveticaBold,
        ri: StandardFonts.HelveticaOblique,
        bi: StandardFonts.HelveticaBoldOblique,
      },
      serif: {
        rn: StandardFonts.TimesRoman,
        bn: StandardFonts.TimesRomanBold,
        ri: StandardFonts.TimesRomanItalic,
        bi: StandardFonts.TimesRomanBoldItalic,
      },
      mono: {
        rn: StandardFonts.Courier,
        bn: StandardFonts.CourierBold,
        ri: StandardFonts.CourierOblique,
        bi: StandardFonts.CourierBoldOblique,
      },
    };
    const famMap = table[family] || table.sans;
    const stdName = famMap[`${isBold ? 'b' : 'r'}${isItalic ? 'i' : 'n'}`];
    fontCache[key] = await doc.embedFont(stdName);
    return fontCache[key];
  };

  const pages = doc.getPages();

  // Pass 1: draw tight, neighbor-clamped background cover rectangles first
  // so no cover box can ever paint over newly drawn replacement text on adjacent lines.
  for (const edit of textEdits) {
    const page = pages[edit.pageNumber - 1];
    if (!page) continue;

    const bg = edit.bgColor || { r: 1, g: 1, b: 1 };
    const origSize = edit.fontSize || 12;
    const padX = Math.min(1.0, origSize * 0.08);
    const coverX = Math.max(0, edit.pdfX - padX);
    const rawRight = edit.pdfX + edit.pdfW + padX;
    const coverRight =
      edit.maxRightPdf != null ? Math.min(rawRight, edit.maxRightPdf) : rawRight;

    const rawBottom = edit.pdfY - Math.max(1.2, origSize * 0.22);
    const coverBottom =
      edit.minBottomPdf != null ? Math.max(rawBottom, edit.minBottomPdf) : rawBottom;
    const rawTop = edit.pdfY + origSize * 0.86;
    const coverTop = edit.maxTopPdf != null ? Math.min(rawTop, edit.maxTopPdf) : rawTop;

    const coverW = Math.max(2, coverRight - coverX);
    const coverH = Math.max(origSize * 0.85, coverTop - coverBottom);

    page.drawRectangle({
      x: coverX,
      y: Math.max(0, coverBottom),
      width: coverW,
      height: coverH,
      color: rgb(bg.r, bg.g, bg.b),
    });
  }

  // Pass 2: draw crisp replacement vector text calibrated to original font width
  for (const edit of textEdits) {
    const page = pages[edit.pageNumber - 1];
    if (!page || edit.deleted || !edit.text || !edit.text.trim()) continue;

    const chosenFont = await getFont(edit.fontFamily || 'sans', Boolean(edit.isBold), Boolean(edit.isItalic));
    const origSize = edit.fontSize || 12;
    const userResized = edit.newFontSize != null && Math.abs(edit.newFontSize - origSize) > 0.05;
    let size = userResized ? edit.newFontSize : origSize;

    // Calibrate StandardFont metric width against original PDF span width when user didn't resize
    if (!userResized && edit.originalText && edit.originalText.length >= 4 && edit.pdfW > 8) {
      try {
        const measuredOrig = chosenFont.widthOfTextAtSize(edit.originalText, origSize);
        if (measuredOrig > 0) {
          const ratio = edit.pdfW / measuredOrig;
          if (ratio < 0.98) {
            size = origSize * Math.max(0.84, Math.min(1.02, ratio));
          }
        }
      } catch {
        // ignore characters outside WinAnsi
      }
    }

    // Prevent colliding with an untouched span immediately to the right on the same line
    if (edit.maxRightPdf != null && edit.maxRightPdf > edit.pdfX + 10) {
      try {
        const availW = edit.maxRightPdf - edit.pdfX - 1;
        const newW = chosenFont.widthOfTextAtSize(edit.text, size);
        if (newW > availW && availW > 0) {
          size = size * Math.max(0.78, availW / newW);
        }
      } catch {
        // ignore
      }
    }

    const colorRgb = hexToRgb(edit.colorHex);
    const words = edit.text.trim().split(/\s+/);
    let drewJustified = false;
    if (edit.isJustified && words.length >= 4 && edit.pdfW > 40) {
      try {
        const wordsW = words.reduce((s, w) => s + chosenFont.widthOfTextAtSize(w, size), 0);
        const natSpace = Math.max(1, chosenFont.widthOfTextAtSize(' ', size));
        const gap = (edit.pdfW - wordsW) / (words.length - 1);
        if (gap >= natSpace * 0.7 && gap <= natSpace * 4.5) {
          let cursorX = edit.pdfX;
          for (const w of words) {
            page.drawText(w, {
              x: cursorX,
              y: edit.pdfY,
              size,
              font: chosenFont,
              color: colorRgb,
            });
            cursorX += chosenFont.widthOfTextAtSize(w, size) + gap;
          }
          drewJustified = true;
        }
      } catch {
        // fall back to single drawText
      }
    }

    if (!drewJustified) {
      page.drawText(edit.text, {
        x: edit.pdfX,
        y: edit.pdfY,
        size,
        font: chosenFont,
        color: colorRgb,
      });
    }
  }

  const fontBold = await getFont('sans', true, false);
  for (const ann of annotations) {
    const page = pages[ann.pageNumber - 1];
    if (!page) continue;
    const { width, height } = page.getSize();
    const color = hexToRgb(ann.colorHex);

    if (ann.type === 'text' && ann.text) {
      const size = ann.fontSize || 15;
      const x = ann.x * width;
      const y = Math.max(12, height - ann.y * height - size);
      page.drawText(ann.text, { x, y, size, font: fontBold, color });
    } else if (ann.type === 'highlight' || ann.type === 'whiteout') {
      const rw = (ann.w || 0.26) * width;
      const rh = (ann.h || 0.045) * height;
      const rx = ann.x * width;
      const ry = Math.max(0, height - ann.y * height - rh);
      page.drawRectangle({
        x: rx,
        y: ry,
        width: rw,
        height: rh,
        color: ann.type === 'whiteout' ? rgb(1, 1, 1) : color,
        opacity: ann.type === 'highlight' ? 0.32 : 1,
      });
    }
  }

  const outBytes = await doc.save();
  const baseName = stripExtension(file.name);
  const totalChanges = textEdits.length + annotations.length;
  return {
    blob: new Blob([outBytes], { type: 'application/pdf' }),
    filename: `${baseName}-editado.pdf`,
    isPdf: true,
    summary: `${totalChanges} ${totalChanges === 1 ? 'cambio aplicado' : 'cambios aplicados'} directamente al PDF (${textEdits.length} textos editados · ${annotations.length} anotaciones)`,
  };
}





