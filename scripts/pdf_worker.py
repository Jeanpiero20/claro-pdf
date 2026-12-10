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


def _hex_to_rgb01(hex_color):
    clean = (hex_color or "#000000").lstrip("#")
    if len(clean) != 6:
        return (0.0, 0.0, 0.0)
    try:
        return (
            int(clean[0:2], 16) / 255.0,
            int(clean[2:4], 16) / 255.0,
            int(clean[4:6], 16) / 255.0,
        )
    except ValueError:
        return (0.0, 0.0, 0.0)


def _resolve_system_font(real_font_name, font_family, is_bold, is_italic):
    """
    Match a PDF font name/family + weight/style to a real installed TrueType font
    on Windows (C:\\Windows\\Fonts) or Linux (/usr/share/fonts), falling back to Base-14.
    Returns (ttf_path_or_none, base14_name).
    """
    name = (real_font_name or "").lower()
    fam = (font_family or "sans").lower()

    if fam == "serif":
        base14 = "tibi" if (is_bold and is_italic) else ("tibo" if is_bold else ("tiit" if is_italic else "tiro"))
    elif fam == "mono":
        base14 = "cobi" if (is_bold and is_italic) else ("cobo" if is_bold else ("coit" if is_italic else "cour"))
    else:
        base14 = "hebi" if (is_bold and is_italic) else ("hebo" if is_bold else ("heit" if is_italic else "helv"))

    win_fonts = Path(os.environ.get("WINDIR", r"C:\Windows")) / "Fonts"
    linux_dirs = [
        Path("/usr/share/fonts/truetype/liberation"),
        Path("/usr/share/fonts/truetype/liberation2"),
        Path("/usr/share/fonts/truetype/dejavu"),
        Path("/usr/share/fonts/truetype/msttcorefonts"),
    ]

    style_idx = (2 if is_italic else 0) + (1 if is_bold else 0)  # 0=reg, 1=bold, 2=italic, 3=bolditalic

    win_map = {
        "calibri": ("calibri.ttf", "calibrib.ttf", "calibrii.ttf", "calibriz.ttf"),
        "arial": ("arial.ttf", "arialbd.ttf", "ariali.ttf", "arialbi.ttf"),
        "helvetica": ("arial.ttf", "arialbd.ttf", "ariali.ttf", "arialbi.ttf"),
        "times": ("times.ttf", "timesbd.ttf", "timesi.ttf", "timesbi.ttf"),
        "georgia": ("georgia.ttf", "georgiab.ttf", "georgiai.ttf", "georgiaz.ttf"),
        "verdana": ("verdana.ttf", "verdanab.ttf", "verdanai.ttf", "verdanaz.ttf"),
        "tahoma": ("tahoma.ttf", "tahomabd.ttf", "tahoma.ttf", "tahomabd.ttf"),
        "segoe": ("segoeui.ttf", "segoeuib.ttf", "segoeuii.ttf", "segoeuiz.ttf"),
        "cambria": ("cambria.ttc", "cambriab.ttf", "cambriai.ttf", "cambriaz.ttf"),
        "courier": ("cour.ttf", "courbd.ttf", "couri.ttf", "courbi.ttf"),
        "consolas": ("consola.ttf", "consolab.ttf", "consolai.ttf", "consolaz.ttf"),
    }

    linux_map = {
        "sans": ("LiberationSans-Regular.ttf", "LiberationSans-Bold.ttf", "LiberationSans-Italic.ttf", "LiberationSans-BoldItalic.ttf"),
        "serif": ("LiberationSerif-Regular.ttf", "LiberationSerif-Bold.ttf", "LiberationSerif-Italic.ttf", "LiberationSerif-BoldItalic.ttf"),
        "mono": ("LiberationMono-Regular.ttf", "LiberationMono-Bold.ttf", "LiberationMono-Italic.ttf", "LiberationMono-BoldItalic.ttf"),
        "dejavu_sans": ("DejaVuSans.ttf", "DejaVuSans-Bold.ttf", "DejaVuSans-Oblique.ttf", "DejaVuSans-BoldOblique.ttf"),
        "dejavu_serif": ("DejaVuSerif.ttf", "DejaVuSerif-Bold.ttf", "DejaVuSerif-Italic.ttf", "DejaVuSerif-BoldItalic.ttf"),
    }

    # Try exact Windows font family match first
    candidate_keys = []
    for key in win_map:
        if key in name:
            candidate_keys.append(key)
    if fam == "serif":
        candidate_keys.extend(["times", "georgia"])
    elif fam == "mono":
        candidate_keys.extend(["cour", "consolas", "courier"])
    else:
        candidate_keys.extend(["arial", "calibri", "segoe", "tahoma"])

    if win_fonts.exists():
        for key in candidate_keys:
            files = win_map.get(key)
            if not files:
                continue
            cand = win_fonts / files[style_idx]
            if cand.exists() and cand.suffix.lower() == ".ttf":
                return (str(cand), base14)

    # Try Linux Liberation (metric-compatible with Arial/Times/Courier) or DejaVu
    linux_keys = [fam] + (["dejavu_serif"] if fam == "serif" else ["dejavu_sans"])
    for key in linux_keys:
        files = linux_map.get(key)
        if not files:
            continue
        fname = files[style_idx]
        for ldir in linux_dirs:
            cand = ldir / fname
            if cand.exists():
                return (str(cand), base14)

    return (None, base14)


def cmd_edit_pdf(in_path, out_path, payload_path):
    import pymupdf

    with open(payload_path, "r", encoding="utf-8") as fh:
        payload = json.load(fh)

    text_edits = payload.get("textEdits") or []
    annotations = payload.get("annotations") or []

    doc = pymupdf.open(in_path)

    edits_by_page = {}
    for ed in text_edits:
        pno = int(ed.get("pageNumber", 1))
        edits_by_page.setdefault(pno, []).append(ed)

    anns_by_page = {}
    for ann in annotations:
        pno = int(ann.get("pageNumber", 1))
        anns_by_page.setdefault(pno, []).append(ann)

    img_none = getattr(pymupdf, "PDF_REDACT_IMAGE_NONE", 0)
    gfx_none = getattr(pymupdf, "PDF_REDACT_LINE_ART_NONE", 0)

    for page_num in sorted(set(edits_by_page.keys()) | set(anns_by_page.keys())):
        if page_num < 1 or page_num > len(doc):
            continue
        page = doc[page_num - 1]
        pw, ph = page.rect.width, page.rect.height
        page_edits = edits_by_page.get(page_num, [])

        # Pass 1: transparently delete ONLY the original text glyphs inside each span
        # (fill=False draws zero white boxes; graphics=NONE keeps underlines/borders/logos intact).
        if page_edits:
            for ed in page_edits:
                orig_size = float(ed.get("fontSize") or 12.0)
                vp_x = float(ed["vpX"]) if ed.get("vpX") is not None else float(ed.get("pdfX", 0.0))
                vp_y = float(ed["vpY"]) if ed.get("vpY") is not None else (ph - float(ed.get("pdfY", 0.0)))
                pdf_w = float(ed.get("pdfW") or max(orig_size * 2.0, 10.0))

                inset_x = min(0.5, pdf_w * 0.08)
                x0 = max(0.0, vp_x + inset_x)
                raw_x1 = min(pw, vp_x + pdf_w - inset_x)
                if ed.get("maxRightVp") is not None:
                    raw_x1 = min(raw_x1, float(ed["maxRightVp"]) - 0.3)
                x1 = max(x0 + 1.0, raw_x1)

                y0 = max(0.0, vp_y - orig_size * 0.65)
                if ed.get("minTopVp") is not None:
                    y0 = max(y0, float(ed["minTopVp"]) + 0.5)
                y1 = min(ph, vp_y + orig_size * 0.14)
                if ed.get("maxBottomVp") is not None:
                    y1 = min(y1, float(ed["maxBottomVp"]) - 0.5)
                if y1 <= y0 + 1.0:
                    y0 = max(0.0, vp_y - orig_size * 0.5)
                    y1 = min(ph, vp_y + 1.0)

                page.add_redact_annot(pymupdf.Rect(x0, y0, x1, y1), fill=False)

            page.apply_redactions(images=img_none, graphics=gfx_none)

        # Pass 2: insert crisp replacement text using matched TrueType system font
        registered_fonts = {}
        font_objects = {}

        def get_page_font(real_name, fam, bold, italic):
            ttf_path, base14 = _resolve_system_font(real_name, fam, bold, italic)
            if ttf_path:
                if ttf_path not in registered_fonts:
                    alias = f"cf{len(registered_fonts)}"
                    page.insert_font(fontname=alias, fontfile=ttf_path)
                    registered_fonts[ttf_path] = alias
                    font_objects[alias] = pymupdf.Font(fontfile=ttf_path)
                alias = registered_fonts[ttf_path]
                return alias, font_objects[alias]
            if base14 not in font_objects:
                font_objects[base14] = pymupdf.Font(base14)
            return base14, font_objects[base14]

        for ed in page_edits:
            if ed.get("deleted"):
                continue
            new_text = ed.get("text") or ""
            if not new_text.strip():
                continue

            orig_size = float(ed.get("fontSize") or 12.0)
            new_size_raw = ed.get("newFontSize")
            user_resized = new_size_raw is not None and abs(float(new_size_raw) - orig_size) > 0.05
            size = float(new_size_raw) if user_resized else orig_size

            vp_x = float(ed["vpX"]) if ed.get("vpX") is not None else float(ed.get("pdfX", 0.0))
            vp_y = float(ed["vpY"]) if ed.get("vpY") is not None else (ph - float(ed.get("pdfY", 0.0)))
            pdf_w = float(ed.get("pdfW") or 0.0)

            font_alias, font_obj = get_page_font(
                ed.get("realFontName", ""),
                ed.get("fontFamily", "sans"),
                bool(ed.get("isBold", False)),
                bool(ed.get("isItalic", False)),
            )

            orig_text = ed.get("originalText") or ""
            if not user_resized and len(orig_text) >= 4 and pdf_w > 8:
                measured_orig = font_obj.text_length(orig_text, fontsize=orig_size)
                if measured_orig > 0:
                    ratio = pdf_w / measured_orig
                    if ratio < 0.98:
                        size = orig_size * max(0.84, min(1.02, ratio))

            if ed.get("maxRightVp") is not None:
                avail_w = float(ed["maxRightVp"]) - vp_x - 1.0
                if avail_w > 10:
                    new_w = font_obj.text_length(new_text, fontsize=size)
                    if new_w > avail_w:
                        size = size * max(0.78, avail_w / new_w)

            color_rgb = _hex_to_rgb01(ed.get("colorHex", "#000000"))
            words = new_text.strip().split()
            drew_justified = False
            if bool(ed.get("isJustified")) and len(words) >= 4 and pdf_w > 40:
                words_w = sum(font_obj.text_length(w, fontsize=size) for w in words)
                nat_space = max(1.0, font_obj.text_length(" ", fontsize=size))
                gap = (pdf_w - words_w) / (len(words) - 1)
                if nat_space * 0.7 <= gap <= nat_space * 4.5:
                    cursor_x = vp_x
                    for w in words:
                        page.insert_text(
                            pymupdf.Point(cursor_x, vp_y),
                            w,
                            fontsize=size,
                            fontname=font_alias,
                            color=color_rgb,
                        )
                        cursor_x += font_obj.text_length(w, fontsize=size) + gap
                    drew_justified = True

            if not drew_justified:
                page.insert_text(
                    pymupdf.Point(vp_x, vp_y),
                    new_text,
                    fontsize=size,
                    fontname=font_alias,
                    color=color_rgb,
                )

        # Pass 3: apply inserted annotations (new text, highlights, whiteout)
        for ann in anns_by_page.get(page_num, []):
            ann_type = ann.get("type")
            color = _hex_to_rgb01(ann.get("colorHex", "#000000"))
            if ann_type == "text" and ann.get("text"):
                fsize = float(ann.get("fontSize") or 15.0)
                ax = float(ann.get("x", 0.1)) * pw
                ay = min(ph - 6.0, float(ann.get("y", 0.1)) * ph + fsize)
                alias, _ = get_page_font("Arial", "sans", True, False)
                page.insert_text(
                    pymupdf.Point(ax, ay),
                    ann["text"],
                    fontsize=fsize,
                    fontname=alias,
                    color=color,
                )
            elif ann_type in ("highlight", "whiteout"):
                rx = float(ann.get("x", 0.1)) * pw
                ry = float(ann.get("y", 0.1)) * ph
                rw = float(ann.get("w", 0.26)) * pw
                rh = float(ann.get("h", 0.045)) * ph
                rect = pymupdf.Rect(rx, ry, rx + rw, ry + rh)
                if ann_type == "whiteout":
                    page.draw_rect(rect, color=None, fill=(1.0, 1.0, 1.0))
                else:
                    page.draw_rect(rect, color=None, fill=color, fill_opacity=0.32)

    try:
        doc.subset_fonts()
    except Exception:
        pass

    doc.save(out_path, deflate=True, garbage=3)
    doc.close()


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
    elif cmd == "edit-pdf":
        cmd_edit_pdf(sys.argv[2], sys.argv[3], sys.argv[4])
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
