#!/usr/bin/env python3
"""
Lightweight CLI worker invoked on-demand by Laravel's PdfToolController.
Handles: pdf-to-word, pdf-to-ppt, pdf-to-excel (with OCR + column clustering),
pdf-to-markdown, extract-images, and sample Office/scanned PDF generators.
"""
import json
import os
import re
import subprocess
import sys
import tempfile
import zipfile
from pathlib import Path


def extract_column_rows_from_words(page):
    words = page.get_text("words") or []
    if not words:
        return []
    words_sorted = sorted(words, key=lambda w: (round(w[1] / 6), w[0]))
    lines = []
    for w in words_sorted:
        x0, y0, x1, y1, text = w[0], w[1], w[2], w[3], (w[4] or "").strip()
        if not text:
            continue
        mid_y = (y0 + y1) / 2.0
        if not lines or abs(mid_y - lines[-1]["y"]) > 8.0:
            lines.append({"y": mid_y, "words": [(x0, x1, text)]})
        else:
            lines[-1]["words"].append((x0, x1, text))

    rows = []
    for line in lines:
        wlist = sorted(line["words"], key=lambda item: item[0])
        cells = []
        current_cell = wlist[0][2]
        prev_x1 = wlist[0][1]
        for x0, x1, text in wlist[1:]:
            if (x0 - prev_x1) > 16.0:
                cells.append(current_cell.strip())
                current_cell = text
            else:
                current_cell += " " + text
            prev_x1 = max(prev_x1, x1)
        if current_cell.strip():
            cells.append(current_cell.strip())
        if cells:
            rows.append(cells)
    return rows


def cmd_pdf_to_word(in_path, out_path):
    from pdf2docx import Converter

    cv = Converter(in_path)
    try:
        cv.convert(out_path)
    finally:
        cv.close()


def cmd_pdf_to_ppt(in_path, out_path):
    import pymupdf
    from pptx import Presentation
    from pptx.util import Inches

    pdf = pymupdf.open(in_path)
    first_rect = pdf[0].rect
    prs = Presentation()
    prs.slide_width = Inches(max(4.0, min(16.0, first_rect.width / 72.0)))
    prs.slide_height = Inches(max(4.0, min(16.0, first_rect.height / 72.0)))
    blank = prs.slide_layouts[6]

    tmp_dir = Path(tempfile.mkdtemp(prefix="claropdf_ppt_"))
    try:
        for idx, page in enumerate(pdf):
            pix = page.get_pixmap(dpi=150)
            img_path = tmp_dir / f"slide_{idx}.png"
            pix.save(img_path)
            slide = prs.slides.add_slide(blank)
            slide.shapes.add_picture(str(img_path), 0, 0, width=prs.slide_width, height=prs.slide_height)
            txt = (page.get_text("text") or "").strip()
            if txt:
                slide.notes_slide.notes_text_frame.text = txt[:4000]
        prs.save(out_path)
    finally:
        pdf.close()
        for f in tmp_dir.glob("*"):
            f.unlink(missing_ok=True)
        tmp_dir.rmdir()


def cmd_pdf_to_excel(in_path, out_path, use_ocr="auto", lang="spa"):
    import shutil
    import pymupdf
    from openpyxl import Workbook
    from openpyxl.styles import Font

    pdf = pymupdf.open(in_path)
    total_chars = sum(len((p.get_text("text") or "").strip()) for p in pdf)
    pdf.close()

    ocr_applied = False
    work_path = in_path
    ocr_tmp = None
    need_ocr = use_ocr == "always" or (use_ocr == "auto" and total_chars < 20)

    if need_ocr and shutil.which("tesseract"):
        allowed = {"spa", "eng", "spa+eng"}
        safe_lang = lang if lang in allowed else "spa"
        ocr_tmp = in_path + ".ocr.pdf"
        cmd = [
            sys.executable, "-m", "ocrmypdf", "-l", safe_lang,
            "--deskew", "--output-type", "pdf",
            "--force-ocr" if use_ocr == "always" else "--skip-text",
            in_path, ocr_tmp,
        ]
        proc = subprocess.run(cmd, capture_output=True, text=True, timeout=180)
        if proc.returncode == 0 and os.path.exists(ocr_tmp):
            work_path = ocr_tmp
            ocr_applied = True

    pdf = pymupdf.open(work_path)
    wb = Workbook()
    first_sheet_used = False
    total_rows = 0

    for idx, page in enumerate(pdf, start=1):
        ws = wb.active if not first_sheet_used else wb.create_sheet()
        first_sheet_used = True
        ws.title = f"Pagina_{idx}"

        extracted_rows = []
        try:
            finder = page.find_tables()
            if finder and finder.tables:
                for table in finder.tables:
                    rows = table.extract() or []
                    non_empty = [r for r in rows if any(c and str(c).strip() for c in r)]
                    if non_empty:
                        extracted_rows.extend(non_empty)
                        extracted_rows.append([])
        except Exception:
            pass

        if not extracted_rows:
            extracted_rows = extract_column_rows_from_words(page)

        if not extracted_rows:
            ws.append(["(Sin datos tabulares o texto detectable en esta página)"])
        else:
            for r_idx, row in enumerate(extracted_rows, start=1):
                clean = [("" if c is None else str(c).strip()) for c in row]
                ws.append(clean)
                total_rows += 1
                if r_idx == 1:
                    for cell in ws[1]:
                        cell.font = Font(bold=True)

        for col in ws.columns:
            max_len = max((len(str(c.value or "")) for c in col), default=10)
            ws.column_dimensions[col[0].column_letter].width = min(max(12, max_len + 3), 52)

    pdf.close()
    wb.save(out_path)
    if ocr_tmp and os.path.exists(ocr_tmp):
        os.unlink(ocr_tmp)
    print(json.dumps({"ocr_applied": ocr_applied, "rows": total_rows}))


def cmd_pdf_to_markdown(in_path):
    import pymupdf4llm

    md = pymupdf4llm.to_markdown(in_path)
    sys.stdout.write(md or "")


def cmd_extract_images(in_path, out_zip):
    import pymupdf

    pdf = pymupdf.open(in_path)
    seen = set()
    extracted = []
    for p_idx, page in enumerate(pdf, start=1):
        for i_idx, info in enumerate(page.get_images(full=True), start=1):
            xref = info[0]
            if xref in seen:
                continue
            seen.add(xref)
            base = pdf.extract_image(xref)
            if base and base.get("image"):
                ext = base.get("ext", "png")
                extracted.append((f"pagina-{p_idx:02d}-img-{i_idx:02d}.{ext}", base["image"]))
    pdf.close()

    if not extracted:
        sys.exit(44)

    with zipfile.ZipFile(out_zip, "w", zipfile.ZIP_DEFLATED) as zf:
        for name, raw in extracted:
            zf.writestr(name, raw)
    print(json.dumps({"count": len(extracted)}))


def cmd_sample_docx(out_path):
    from docx import Document

    doc = Document()
    doc.add_heading("Propuesta de Proyecto — Documento Word de Ejemplo", level=0)
    doc.add_paragraph("Documento .docx generado desde Laravel ClaroPDF para probar Word a PDF con LibreOffice.")
    doc.add_heading("1. Objetivos", level=1)
    for item in [
        "Convertir Word, Excel y PowerPoint a PDF con alta fidelidad.",
        "100% libre y sin marcas de agua.",
    ]:
        doc.add_paragraph(item, style="List Bullet")
    doc.save(out_path)


def cmd_sample_xlsx(out_path):
    from openpyxl import Workbook
    from openpyxl.styles import Font

    wb = Workbook()
    ws = wb.active
    ws.title = "Presupuesto"
    rows = [
        ["Concepto", "Categoría", "Cantidad", "Costo (USD)", "Total (USD)"],
        ["Servidor Cloud", "Operaciones", 2, 45, 90],
        ["Diseño UI/UX", "Producto", 15, 35, 525],
        ["QA y Pruebas", "Calidad", 8, 30, 240],
    ]
    for r_i, row in enumerate(rows, start=1):
        ws.append(row)
        if r_i == 1:
            for c in ws[1]:
                c.font = Font(bold=True)
    wb.save(out_path)


def cmd_sample_pptx(out_path):
    from pptx import Presentation

    prs = Presentation()
    s1 = prs.slides.add_slide(prs.slide_layouts[0])
    s1.shapes.title.text = "ClaroPDF Laravel — Presentación"
    s1.placeholders[1].text = "Conversión PowerPoint a PDF 100% libre y sin marcas de agua"
    prs.save(out_path)


def cmd_sample_scanned_pdf(out_path):
    import io
    import pymupdf

    # Render a clean invoice table onto a temporary vector PDF, rasterize to PNG,
    # and embed as an image-only PDF (zero selectable text) to test OCR & OCR->Excel.
    src = pymupdf.open()
    page = src.new_page(width=595, height=842)
    page.insert_text((50, 70), "FACTURA COMERCIAL ESCANEADA #2026-041", fontsize=18)
    page.insert_text((50, 100), "Cliente: Empresa Demo S.A.    Fecha: 10/12/2026", fontsize=11)

    rows = [
        ("Codigo", "Producto", "Cant", "Precio", "Total"),
        ("A-101", "Laptop Pro 14", "2", "1200", "2400"),
        ("B-205", "Monitor 27 UHD", "3", "350", "1050"),
        ("C-310", "Teclado Mecanico", "5", "80", "400"),
        ("TOTAL", "Importe Neto USD", "", "", "3850"),
    ]
    col_x = [50, 140, 320, 400, 480]
    y = 155
    for idx, row in enumerate(rows):
        for c_i, val in enumerate(row):
            page.insert_text((col_x[c_i], y), val, fontsize=12 if idx in (0, len(rows) - 1) else 11)
        y += 32

    pix = page.get_pixmap(dpi=160)
    img_bytes = pix.tobytes("jpeg", jpg_quality=90)
    src.close()

    out_pdf = pymupdf.open()
    out_page = out_pdf.new_page(width=595, height=842)
    out_page.insert_image(out_page.rect, stream=img_bytes)
    out_pdf.save(out_path, deflate=True, garbage=4)
    out_pdf.close()


def main():
    if len(sys.argv) < 3:
        sys.stderr.write("Usage: pdf_worker.py <command> <args...>\n")
        sys.exit(1)

    cmd = sys.argv[1]
    if cmd == "pdf-to-word":
        cmd_pdf_to_word(sys.argv[2], sys.argv[3])
    elif cmd == "pdf-to-ppt":
        cmd_pdf_to_ppt(sys.argv[2], sys.argv[3])
    elif cmd == "pdf-to-excel":
        cmd_pdf_to_excel(
            sys.argv[2],
            sys.argv[3],
            sys.argv[4] if len(sys.argv) > 4 else "auto",
            sys.argv[5] if len(sys.argv) > 5 else "spa",
        )
    elif cmd == "pdf-to-markdown":
        cmd_pdf_to_markdown(sys.argv[2])
    elif cmd == "extract-images":
        cmd_extract_images(sys.argv[2], sys.argv[3])
    elif cmd == "sample-docx":
        cmd_sample_docx(sys.argv[2])
    elif cmd == "sample-xlsx":
        cmd_sample_xlsx(sys.argv[2])
    elif cmd == "sample-pptx":
        cmd_sample_pptx(sys.argv[2])
    elif cmd == "sample-scanned-pdf":
        cmd_sample_scanned_pdf(sys.argv[2])
    else:
        sys.stderr.write(f"Unknown command: {cmd}\n")
        sys.exit(2)


if __name__ == "__main__":
    main()
