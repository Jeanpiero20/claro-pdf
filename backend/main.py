import os
import re
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path
from typing import Optional

from fastapi import FastAPI, File, Form, HTTPException, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse
from starlette.background import BackgroundTask

MAX_UPLOAD_MB = int(os.getenv("MAX_UPLOAD_MB", "50"))
MAX_UPLOAD_BYTES = MAX_UPLOAD_MB * 1024 * 1024

ALLOWED_OFFICE_EXTS = {
    ".doc",
    ".docx",
    ".xls",
    ".xlsx",
    ".ppt",
    ".pptx",
    ".odt",
    ".ods",
    ".odp",
    ".rtf",
}

app = FastAPI(
    title="ClaroPDF Processing API",
    description="Backend híbrido para compresión Ghostscript, Office <-> PDF, OCR Tesseract y cifrado AES-256 sin marcas de agua.",
    version="3.0.0",
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
    expose_headers=[
        "X-Original-Size",
        "X-Output-Size",
        "X-Engine-Used",
        "X-Ocr-Applied",
        "X-Rows-Extracted",
        "Content-Disposition",
    ],
)


def sanitize_stem(filename: str) -> str:
    stem = Path(filename or "documento").stem
    cleaned = re.sub(r"[^a-zA-Z0-9._-]+", "-", stem).strip("-")
    return cleaned or "documento"


async def save_upload(upload: UploadFile, dest_path: Path) -> int:
    total = 0
    with dest_path.open("wb") as out:
        while True:
            chunk = await upload.read(1024 * 1024)
            if not chunk:
                break
            total += len(chunk)
            if total > MAX_UPLOAD_BYTES:
                raise HTTPException(
                    status_code=413,
                    detail=f"El archivo supera el límite de {MAX_UPLOAD_MB} MB.",
                )
            out.write(chunk)
    if total == 0:
        raise HTTPException(status_code=400, detail="El archivo subido está vacío.")
    return total


def find_soffice() -> Optional[str]:
    return shutil.which("soffice") or shutil.which("libreoffice")


def check_pdf2docx() -> bool:
    try:
        import pdf2docx  # noqa: F401
        return True
    except Exception:
        return False


def check_ocrmypdf() -> bool:
    try:
        import ocrmypdf  # noqa: F401
        return bool(shutil.which("tesseract"))
    except Exception:
        return False


@app.get("/api/health")
def health():
    return {
        "status": "ok",
        "maxUploadMb": MAX_UPLOAD_MB,
        "engines": {
            "ghostscript": bool(shutil.which("gs")),
            "libreoffice": bool(find_soffice()),
            "qpdf": bool(shutil.which("qpdf")),
            "pdf2docx": check_pdf2docx(),
            "ocr": check_ocrmypdf(),
            "pptx": True,
            "excel": True,
            "markdown": True,
        },
    }


@app.post("/api/compress")
async def compress_pdf(
    file: UploadFile = File(...),
    level: str = Form("recommended"),
):
    gs_bin = shutil.which("gs")
    if not gs_bin:
        raise HTTPException(status_code=503, detail="Ghostscript no está disponible en el servidor.")

    tmp_dir = Path(tempfile.mkdtemp(prefix="claropdf_gs_"))
    try:
        in_path = tmp_dir / "input.pdf"
        out_path = tmp_dir / "output.pdf"
        original_size = await save_upload(file, in_path)

        # Map UI levels to Ghostscript PDFSETTINGS presets (preserves vector text!)
        preset_map = {
            "extreme": "/screen",       # ~72 dpi images, maximum reduction
            "recommended": "/ebook",    # ~150 dpi images, great balance
            "basic": "/printer",        # ~300 dpi images, high fidelity
        }
        pdf_setting = preset_map.get(level, "/ebook")

        cmd = [
            gs_bin,
            "-sDEVICE=pdfwrite",
            "-dCompatibilityLevel=1.5",
            f"-dPDFSETTINGS={pdf_setting}",
            "-dNOPAUSE",
            "-dQUIET",
            "-dBATCH",
            "-dDetectDuplicateImages=true",
            "-dCompressFonts=true",
            f"-sOutputFile={out_path}",
            str(in_path),
        ]

        proc = subprocess.run(cmd, capture_output=True, text=True, timeout=90)
        if proc.returncode != 0 or not out_path.exists():
            raise HTTPException(
                status_code=500,
                detail="Ghostscript no pudo comprimir este archivo PDF. Verifica que no esté dañado o protegido.",
            )

        out_size = out_path.stat().st_size
        # Safeguard: never return a file larger than the original
        final_path = out_path if out_size < original_size else in_path
        final_size = final_path.stat().st_size
        out_name = f"{sanitize_stem(file.filename)}-comprimido.pdf"

        return FileResponse(
            path=final_path,
            media_type="application/pdf",
            filename=out_name,
            headers={
                "X-Original-Size": str(original_size),
                "X-Output-Size": str(final_size),
                "X-Engine-Used": "ghostscript",
            },
            background=BackgroundTask(shutil.rmtree, tmp_dir, ignore_errors=True),
        )
    except HTTPException:
        shutil.rmtree(tmp_dir, ignore_errors=True)
        raise
    except subprocess.TimeoutExpired:
        shutil.rmtree(tmp_dir, ignore_errors=True)
        raise HTTPException(status_code=504, detail="Tiempo de espera agotado al comprimir el PDF.")
    except Exception as exc:
        shutil.rmtree(tmp_dir, ignore_errors=True)
        raise HTTPException(status_code=500, detail=f"Error interno: {exc}")


@app.post("/api/office-to-pdf")
async def office_to_pdf(file: UploadFile = File(...)):
    soffice_bin = find_soffice()
    if not soffice_bin:
        raise HTTPException(status_code=503, detail="LibreOffice no está disponible en el servidor.")

    ext = Path(file.filename or "").suffix.lower()
    if ext not in ALLOWED_OFFICE_EXTS:
        raise HTTPException(
            status_code=400,
            detail=f"Formato no soportado ({ext or 'desconocido'}). Usa Word, Excel, PowerPoint, ODT/ODS/ODP o RTF.",
        )

    tmp_dir = Path(tempfile.mkdtemp(prefix="claropdf_lo_"))
    try:
        stem = sanitize_stem(file.filename)
        in_path = tmp_dir / f"{stem}{ext}"
        profile_dir = tmp_dir / "lo_profile"
        out_dir = tmp_dir / "out"
        out_dir.mkdir(parents=True, exist_ok=True)
        await save_upload(file, in_path)

        cmd = [
            soffice_bin,
            "--headless",
            "--nologo",
            "--nodefault",
            "--nofirststartwizard",
            f"-env:UserInstallation=file://{profile_dir}",
            "--convert-to",
            "pdf",
            "--outdir",
            str(out_dir),
            str(in_path),
        ]

        proc = subprocess.run(cmd, capture_output=True, text=True, timeout=120)
        pdf_candidates = list(out_dir.glob("*.pdf"))
        if proc.returncode != 0 or not pdf_candidates:
            raise HTTPException(
                status_code=500,
                detail="LibreOffice no pudo convertir este archivo a PDF. Verifica que el documento no esté corrupto.",
            )

        out_pdf = pdf_candidates[0]
        return FileResponse(
            path=out_pdf,
            media_type="application/pdf",
            filename=f"{stem}.pdf",
            headers={"X-Engine-Used": "libreoffice"},
            background=BackgroundTask(shutil.rmtree, tmp_dir, ignore_errors=True),
        )
    except HTTPException:
        shutil.rmtree(tmp_dir, ignore_errors=True)
        raise
    except subprocess.TimeoutExpired:
        shutil.rmtree(tmp_dir, ignore_errors=True)
        raise HTTPException(status_code=504, detail="Tiempo de espera agotado al convertir el documento.")
    except Exception as exc:
        shutil.rmtree(tmp_dir, ignore_errors=True)
        raise HTTPException(status_code=500, detail=f"Error al convertir el documento: {exc}")


@app.post("/api/pdf-to-word")
async def pdf_to_word(file: UploadFile = File(...)):
    try:
        from pdf2docx import Converter
    except ImportError:
        raise HTTPException(status_code=503, detail="pdf2docx no está instalado en el servidor.")

    tmp_dir = Path(tempfile.mkdtemp(prefix="claropdf_docx_"))
    try:
        stem = sanitize_stem(file.filename)
        in_path = tmp_dir / "input.pdf"
        out_path = tmp_dir / f"{stem}.docx"
        await save_upload(file, in_path)

        cv = Converter(str(in_path))
        try:
            cv.convert(str(out_path))
        finally:
            cv.close()

        if not out_path.exists() or out_path.stat().st_size == 0:
            raise HTTPException(status_code=500, detail="No se pudo generar el documento Word (.docx).")

        return FileResponse(
            path=out_path,
            media_type="application/vnd.openxmlformats-officedocument.wordprocessingml.document",
            filename=f"{stem}.docx",
            headers={"X-Engine-Used": "pdf2docx"},
            background=BackgroundTask(shutil.rmtree, tmp_dir, ignore_errors=True),
        )
    except HTTPException:
        shutil.rmtree(tmp_dir, ignore_errors=True)
        raise
    except Exception as exc:
        shutil.rmtree(tmp_dir, ignore_errors=True)
        raise HTTPException(
            status_code=500,
            detail=f"Error al convertir PDF a Word: {exc}",
        )


@app.post("/api/protect")
async def protect_pdf(
    file: UploadFile = File(...),
    password: str = Form(...),
    allow_print: bool = Form(True),
):
    qpdf_bin = shutil.which("qpdf")
    if not qpdf_bin:
        raise HTTPException(status_code=503, detail="qpdf no está disponible en el servidor.")

    clean_pw = password.strip()
    if len(clean_pw) < 3:
        raise HTTPException(status_code=400, detail="La contraseña debe tener al menos 3 caracteres.")

    tmp_dir = Path(tempfile.mkdtemp(prefix="claropdf_prot_"))
    try:
        stem = sanitize_stem(file.filename)
        in_path = tmp_dir / "input.pdf"
        out_path = tmp_dir / f"{stem}-protegido.pdf"
        await save_upload(file, in_path)

        print_flag = "full" if allow_print else "none"
        cmd = [
            qpdf_bin,
            "--encrypt",
            clean_pw,
            clean_pw,
            "256",
            f"--print={print_flag}",
            "--modify=none",
            "--",
            str(in_path),
            str(out_path),
        ]
        proc = subprocess.run(cmd, capture_output=True, text=True, timeout=60)
        if proc.returncode not in (0, 3) or not out_path.exists():
            raise HTTPException(
                status_code=400,
                detail="No se pudo cifrar el PDF. Asegúrate de que el archivo no esté ya bloqueado con otra clave.",
            )

        return FileResponse(
            path=out_path,
            media_type="application/pdf",
            filename=f"{stem}-protegido.pdf",
            headers={"X-Engine-Used": "qpdf-aes256"},
            background=BackgroundTask(shutil.rmtree, tmp_dir, ignore_errors=True),
        )
    except HTTPException:
        shutil.rmtree(tmp_dir, ignore_errors=True)
        raise
    except Exception as exc:
        shutil.rmtree(tmp_dir, ignore_errors=True)
        raise HTTPException(status_code=500, detail=f"Error al proteger el PDF: {exc}")


@app.post("/api/unlock")
async def unlock_pdf(
    file: UploadFile = File(...),
    password: str = Form(""),
):
    qpdf_bin = shutil.which("qpdf")
    if not qpdf_bin:
        raise HTTPException(status_code=503, detail="qpdf no está disponible en el servidor.")

    tmp_dir = Path(tempfile.mkdtemp(prefix="claropdf_unlk_"))
    try:
        stem = sanitize_stem(file.filename)
        in_path = tmp_dir / "input.pdf"
        out_path = tmp_dir / f"{stem}-desbloqueado.pdf"
        await save_upload(file, in_path)

        cmd = [
            qpdf_bin,
            f"--password={password}",
            "--decrypt",
            str(in_path),
            str(out_path),
        ]
        proc = subprocess.run(cmd, capture_output=True, text=True, timeout=60)
        if proc.returncode not in (0, 3) or not out_path.exists():
            stderr_lower = (proc.stderr or "").lower()
            if "invalid password" in stderr_lower:
                raise HTTPException(status_code=401, detail="Contraseña incorrecta para este PDF.")
            raise HTTPException(status_code=400, detail="No se pudo desbloquear este archivo PDF.")

        return FileResponse(
            path=out_path,
            media_type="application/pdf",
            filename=f"{stem}-desbloqueado.pdf",
            headers={"X-Engine-Used": "qpdf"},
            background=BackgroundTask(shutil.rmtree, tmp_dir, ignore_errors=True),
        )
    except HTTPException:
        shutil.rmtree(tmp_dir, ignore_errors=True)
        raise
    except Exception as exc:
        shutil.rmtree(tmp_dir, ignore_errors=True)
        raise HTTPException(status_code=500, detail=f"Error al desbloquear el PDF: {exc}")


@app.get("/api/sample-docx")
def sample_docx():
    """Generate a realistic Spanish Word (.docx) document on the fly for 1-click testing."""
    try:
        from docx import Document
    except ImportError:
        raise HTTPException(status_code=503, detail="python-docx no está instalado.")

    tmp_dir = Path(tempfile.mkdtemp(prefix="claropdf_sdocx_"))
    out_path = tmp_dir / "Propuesta-Proyecto-Ejemplo.docx"
    doc = Document()
    doc.add_heading("Propuesta de Proyecto — Documento Word de Ejemplo", level=0)
    doc.add_paragraph(
        "Este archivo .docx fue generado al instante para probar la conversión de Word a PDF "
        "con LibreOffice en modo headless dentro de ClaroPDF (100% libre y sin marcas de agua)."
    )
    doc.add_heading("1. Objetivos del trimestre", level=1)
    for item in [
        "Convertir documentos Word, Excel y PowerPoint a PDF con alta fidelidad.",
        "Reducir el peso de archivos PDF pesados conservando texto vectorial buscable.",
        "Proteger documentos sensibles con cifrado AES-256 estándar.",
    ]:
        doc.add_paragraph(item, style="List Bullet")

    doc.add_heading("2. Resumen de entregas", level=1)
    table = doc.add_table(rows=4, cols=3)
    table.style = "Table Grid"
    headers = ["Módulo", "Motor", "Estado"]
    rows_data = [
        ("Office a PDF", "LibreOffice Headless", "Activo"),
        ("PDF a Word", "pdf2docx", "Activo"),
        ("Compresión Pro", "Ghostscript", "Activo"),
    ]
    for col_idx, text in enumerate(headers):
        table.rows[0].cells[col_idx].text = text
    for row_idx, r in enumerate(rows_data, start=1):
        for col_idx, text in enumerate(r):
            table.rows[row_idx].cells[col_idx].text = text

    doc.save(out_path)
    return FileResponse(
        path=out_path,
        media_type="application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        filename="Propuesta-Proyecto-Ejemplo.docx",
        background=BackgroundTask(shutil.rmtree, tmp_dir, ignore_errors=True),
    )


@app.post("/api/ocr")
async def ocr_pdf(
    file: UploadFile = File(...),
    language: str = Form("spa"),
    deskew: bool = Form(True),
    force_ocr: bool = Form(False),
):
    if not check_ocrmypdf():
        raise HTTPException(status_code=503, detail="Tesseract OCR / ocrmypdf no está disponible en el servidor.")

    allowed_langs = {"spa", "eng", "spa+eng"}
    lang = language if language in allowed_langs else "spa"

    tmp_dir = Path(tempfile.mkdtemp(prefix="claropdf_ocr_"))
    try:
        stem = sanitize_stem(file.filename)
        in_path = tmp_dir / "input.pdf"
        out_path = tmp_dir / f"{stem}-ocr.pdf"
        await save_upload(file, in_path)

        cmd = [
            sys.executable,
            "-m",
            "ocrmypdf",
            "-l",
            lang,
            "--output-type",
            "pdf",
            "--optimize",
            "1",
        ]
        if deskew:
            cmd.append("--deskew")
        if force_ocr:
            cmd.append("--force-ocr")
        else:
            cmd.append("--skip-text")
        cmd.extend([str(in_path), str(out_path)])

        proc = subprocess.run(cmd, capture_output=True, text=True, timeout=180)
        if proc.returncode != 0 or not out_path.exists():
            err_msg = (proc.stderr or proc.stdout or "").strip()
            raise HTTPException(
                status_code=500,
                detail=f"No se pudo completar el OCR del PDF. {err_msg[:220]}",
            )

        return FileResponse(
            path=out_path,
            media_type="application/pdf",
            filename=f"{stem}-ocr.pdf",
            headers={"X-Engine-Used": f"ocrmypdf-{lang}"},
            background=BackgroundTask(shutil.rmtree, tmp_dir, ignore_errors=True),
        )
    except HTTPException:
        shutil.rmtree(tmp_dir, ignore_errors=True)
        raise
    except subprocess.TimeoutExpired:
        shutil.rmtree(tmp_dir, ignore_errors=True)
        raise HTTPException(status_code=504, detail="Tiempo de espera agotado al ejecutar OCR.")
    except Exception as exc:
        shutil.rmtree(tmp_dir, ignore_errors=True)
        raise HTTPException(status_code=500, detail=f"Error interno en OCR: {exc}")


@app.get("/api/sample-scanned-pdf")
def sample_scanned_pdf():
    """Generate a crisp image-only (scanned) Spanish PDF with NO text layer to test OCR."""
    try:
        import img2pdf
        from PIL import Image, ImageDraw, ImageFont
    except ImportError:
        raise HTTPException(status_code=503, detail="Dependencias de imagen para ejemplo OCR no disponibles.")

    tmp_dir = Path(tempfile.mkdtemp(prefix="claropdf_socr_"))
    img_path = tmp_dir / "escaneado.png"
    pdf_path = tmp_dir / "Factura-Escaneada-Ejemplo.pdf"

    img = Image.new("RGB", (1240, 1754), (255, 255, 255))
    draw = ImageDraw.Draw(img)

    font_bold_path = "/usr/share/fonts/truetype/liberation/LiberationSans-Bold.ttf"
    font_reg_path = "/usr/share/fonts/truetype/liberation/LiberationSans-Regular.ttf"
    try:
        f_title = ImageFont.truetype(font_bold_path, 48)
        f_sub = ImageFont.truetype(font_bold_path, 30)
        f_body = ImageFont.truetype(font_reg_path, 28)
    except Exception:
        f_title = f_sub = f_body = ImageFont.load_default()

    draw.rectangle([(0, 0), (1240, 24)], fill=(229, 50, 45))
    draw.text((90, 90), "DOCUMENTO ESCANEADO DE EJEMPLO", fill=(24, 24, 27), font=f_title)
    draw.text((90, 165), "Solo imagen rasterizada (sin capa de texto seleccionable)", fill=(82, 82, 91), font=f_body)
    draw.line([(90, 225), (1150, 225)], fill=(212, 209, 200), width=3)

    lines = [
        ("Resumen del comprobante", True),
        ("Cliente: Estudio Digital Horizonte S.A.", False),
        ("Referencia: FAC-2026-0418", False),
        ("Fecha de emision: 10 de diciembre de 2026", False),
        ("", False),
        ("Detalle de conceptos", True),
        ("1. Digitalizacion de archivo historico — 450 paginas", False),
        ("2. Reconocimiento optico de caracteres (OCR) en espanol", False),
        ("3. Verificacion de integridad y entrega en formato PDF", False),
        ("", False),
        ("Prueba recomendada:", True),
        ("Ejecuta OCR en esta herramienta y luego abre el resultado en", False),
        ("Extraer Texto (TXT) para comprobar que todo este contenido", False),
        ("ahora es 100 por ciento buscable y seleccionable.", False),
    ]

    y = 285
    for text, is_heading in lines:
        if text:
            draw.text((90, y), text, fill=(24, 24, 27), font=f_sub if is_heading else f_body)
        y += 58 if is_heading else 50

    img.save(img_path, format="PNG")
    with pdf_path.open("wb") as f:
        f.write(img2pdf.convert(str(img_path)))

    return FileResponse(
        path=pdf_path,
        media_type="application/pdf",
        filename="Factura-Escaneada-Ejemplo.pdf",
        background=BackgroundTask(shutil.rmtree, tmp_dir, ignore_errors=True),
    )


@app.post("/api/pdf-to-ppt")
async def pdf_to_ppt(file: UploadFile = File(...)):
    import pymupdf
    from pptx import Presentation
    from pptx.util import Inches

    tmp_dir = Path(tempfile.mkdtemp(prefix="claropdf_ppt_"))
    try:
        stem = sanitize_stem(file.filename)
        in_path = tmp_dir / "input.pdf"
        out_path = tmp_dir / f"{stem}.pptx"
        await save_upload(file, in_path)

        pdf = pymupdf.open(in_path)
        if pdf.page_count == 0:
            raise HTTPException(status_code=400, detail="El PDF no contiene páginas.")

        first_rect = pdf[0].rect
        prs = Presentation()
        prs.slide_width = Inches(max(4.0, min(16.0, first_rect.width / 72.0)))
        prs.slide_height = Inches(max(4.0, min(16.0, first_rect.height / 72.0)))
        blank_layout = prs.slide_layouts[6]

        for idx, page in enumerate(pdf):
            pix = page.get_pixmap(dpi=150)
            img_path = tmp_dir / f"slide_{idx}.png"
            pix.save(img_path)

            slide = prs.slides.add_slide(blank_layout)
            slide.shapes.add_picture(
                str(img_path),
                0,
                0,
                width=prs.slide_width,
                height=prs.slide_height,
            )
            page_text = (page.get_text("text") or "").strip()
            if page_text:
                slide.notes_slide.notes_text_frame.text = page_text[:4000]

        pdf.close()
        prs.save(out_path)

        return FileResponse(
            path=out_path,
            media_type="application/vnd.openxmlformats-officedocument.presentationml.presentation",
            filename=f"{stem}.pptx",
            headers={"X-Engine-Used": "pymupdf-pptx"},
            background=BackgroundTask(shutil.rmtree, tmp_dir, ignore_errors=True),
        )
    except HTTPException:
        shutil.rmtree(tmp_dir, ignore_errors=True)
        raise
    except Exception as exc:
        shutil.rmtree(tmp_dir, ignore_errors=True)
        raise HTTPException(status_code=500, detail=f"Error al convertir PDF a PowerPoint: {exc}")


def _extract_column_rows_from_words(page) -> list[list[str]]:
    """Group PyMuPDF words into visual rows and split into Excel columns by horizontal gaps."""
    words = page.get_text("words") or []
    if not words:
        return []
    # words items: (x0, y0, x1, y1, text, block_no, line_no, word_no)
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
            gap = x0 - prev_x1
            if gap > 16.0:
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


@app.post("/api/pdf-to-excel")
async def pdf_to_excel(
    file: UploadFile = File(...),
    use_ocr: str = Form("auto"),
    language: str = Form("spa"),
):
    import pymupdf
    from openpyxl import Workbook
    from openpyxl.styles import Font

    tmp_dir = Path(tempfile.mkdtemp(prefix="claropdf_xls_"))
    try:
        stem = sanitize_stem(file.filename)
        in_path = tmp_dir / "input.pdf"
        await save_upload(file, in_path)

        pdf = pymupdf.open(in_path)
        total_chars = sum(len((p.get_text("text") or "").strip()) for p in pdf)
        pdf.close()

        ocr_applied = False
        work_path = in_path
        need_ocr = use_ocr == "always" or (use_ocr == "auto" and total_chars < 20)

        if need_ocr and check_ocrmypdf():
            allowed_langs = {"spa", "eng", "spa+eng"}
            lang = language if language in allowed_langs else "spa"
            ocr_path = tmp_dir / "ocr_input.pdf"
            cmd = [
                sys.executable,
                "-m",
                "ocrmypdf",
                "-l",
                lang,
                "--deskew",
                "--output-type",
                "pdf",
                "--force-ocr" if use_ocr == "always" else "--skip-text",
                str(in_path),
                str(ocr_path),
            ]
            proc = subprocess.run(cmd, capture_output=True, text=True, timeout=180)
            if proc.returncode == 0 and ocr_path.exists():
                work_path = ocr_path
                ocr_applied = True

        out_path = tmp_dir / f"{stem}.xlsx"
        pdf = pymupdf.open(work_path)
        wb = Workbook()
        first_sheet_used = False
        tables_found = 0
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
                            tables_found += 1
                            extracted_rows.extend(non_empty)
                            extracted_rows.append([])
            except Exception:
                pass

            if not extracted_rows:
                extracted_rows = _extract_column_rows_from_words(page)

            if not extracted_rows:
                ws.append(["(Sin datos tabulares o texto detectable en esta página)"])
            else:
                for r_idx, row in enumerate(extracted_rows, start=1):
                    clean_row = [("" if cell is None else str(cell).strip()) for cell in row]
                    ws.append(clean_row)
                    total_rows += 1
                    if r_idx == 1:
                        for cell in ws[1]:
                            cell.font = Font(bold=True)

            for col in ws.columns:
                max_len = max((len(str(c.value or "")) for c in col), default=10)
                ws.column_dimensions[col[0].column_letter].width = min(max(12, max_len + 3), 52)

        pdf.close()
        wb.save(out_path)

        return FileResponse(
            path=out_path,
            media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
            filename=f"{stem}.xlsx",
            headers={
                "X-Engine-Used": "ocr-excel" if ocr_applied else "pymupdf-excel",
                "X-Ocr-Applied": "true" if ocr_applied else "false",
                "X-Rows-Extracted": str(total_rows),
            },
            background=BackgroundTask(shutil.rmtree, tmp_dir, ignore_errors=True),
        )
    except HTTPException:
        shutil.rmtree(tmp_dir, ignore_errors=True)
        raise
    except subprocess.TimeoutExpired:
        shutil.rmtree(tmp_dir, ignore_errors=True)
        raise HTTPException(status_code=504, detail="Tiempo de espera agotado al ejecutar OCR a Excel.")
    except Exception as exc:
        shutil.rmtree(tmp_dir, ignore_errors=True)
        raise HTTPException(status_code=500, detail=f"Error al convertir PDF a Excel: {exc}")


@app.post("/api/pdf-to-pdfa")
async def pdf_to_pdfa(file: UploadFile = File(...)):
    gs_bin = shutil.which("gs")
    if not gs_bin:
        raise HTTPException(status_code=503, detail="Ghostscript no está disponible en el servidor.")

    tmp_dir = Path(tempfile.mkdtemp(prefix="claropdf_pdfa_"))
    try:
        stem = sanitize_stem(file.filename)
        in_path = tmp_dir / "input.pdf"
        out_path = tmp_dir / f"{stem}-pdfa.pdf"
        await save_upload(file, in_path)

        cmd = [
            gs_bin,
            "-dPDFA=2",
            "-dBATCH",
            "-dNOPAUSE",
            "-dQUIET",
            "-sColorConversionStrategy=RGB",
            "-sDEVICE=pdfwrite",
            "-dPDFACompatibilityPolicy=1",
            f"-sOutputFile={out_path}",
            str(in_path),
        ]
        proc = subprocess.run(cmd, capture_output=True, text=True, timeout=90)
        if proc.returncode != 0 or not out_path.exists():
            raise HTTPException(status_code=500, detail="Ghostscript no pudo convertir el archivo a PDF/A.")

        return FileResponse(
            path=out_path,
            media_type="application/pdf",
            filename=f"{stem}-pdfa.pdf",
            headers={"X-Engine-Used": "ghostscript-pdfa2"},
            background=BackgroundTask(shutil.rmtree, tmp_dir, ignore_errors=True),
        )
    except HTTPException:
        shutil.rmtree(tmp_dir, ignore_errors=True)
        raise
    except Exception as exc:
        shutil.rmtree(tmp_dir, ignore_errors=True)
        raise HTTPException(status_code=500, detail=f"Error al convertir a PDF/A: {exc}")


@app.post("/api/repair")
async def repair_pdf(file: UploadFile = File(...)):
    qpdf_bin = shutil.which("qpdf")
    gs_bin = shutil.which("gs")
    if not qpdf_bin and not gs_bin:
        raise HTTPException(status_code=503, detail="No hay motores de reparación disponibles.")

    tmp_dir = Path(tempfile.mkdtemp(prefix="claropdf_rep_"))
    try:
        stem = sanitize_stem(file.filename)
        in_path = tmp_dir / "input.pdf"
        out_path = tmp_dir / f"{stem}-reparado.pdf"
        await save_upload(file, in_path)

        repaired = False
        engine_used = "qpdf"

        if qpdf_bin:
            cmd = [qpdf_bin, "--warning-exit-0", "--linearize", str(in_path), str(out_path)]
            proc = subprocess.run(cmd, capture_output=True, text=True, timeout=90)
            if proc.returncode in (0, 3) and out_path.exists() and out_path.stat().st_size > 0:
                repaired = True

        if not repaired and gs_bin:
            engine_used = "ghostscript"
            cmd = [
                gs_bin,
                "-o",
                str(out_path),
                "-sDEVICE=pdfwrite",
                "-dPDFSETTINGS=/prepress",
                "-dNOPAUSE",
                "-dQUIET",
                "-dBATCH",
                str(in_path),
            ]
            proc = subprocess.run(cmd, capture_output=True, text=True, timeout=90)
            if proc.returncode == 0 and out_path.exists() and out_path.stat().st_size > 0:
                repaired = True

        if not repaired:
            raise HTTPException(
                status_code=400,
                detail="El archivo está demasiado dañado o protegido para poder reconstruirse.",
            )

        return FileResponse(
            path=out_path,
            media_type="application/pdf",
            filename=f"{stem}-reparado.pdf",
            headers={"X-Engine-Used": engine_used},
            background=BackgroundTask(shutil.rmtree, tmp_dir, ignore_errors=True),
        )
    except HTTPException:
        shutil.rmtree(tmp_dir, ignore_errors=True)
        raise
    except Exception as exc:
        shutil.rmtree(tmp_dir, ignore_errors=True)
        raise HTTPException(status_code=500, detail=f"Error al reparar el PDF: {exc}")


@app.post("/api/html-to-pdf")
async def html_to_pdf(
    file: Optional[UploadFile] = File(None),
    html_content: Optional[str] = Form(None),
    title: str = Form("documento-web"),
):
    soffice_bin = find_soffice()
    if not soffice_bin:
        raise HTTPException(status_code=503, detail="LibreOffice no está disponible en el servidor.")

    tmp_dir = Path(tempfile.mkdtemp(prefix="claropdf_html_"))
    try:
        stem = sanitize_stem(file.filename if file else title)
        in_path = tmp_dir / f"{stem}.html"
        profile_dir = tmp_dir / "lo_profile"
        out_dir = tmp_dir / "out"
        out_dir.mkdir(parents=True, exist_ok=True)

        if file is not None:
            await save_upload(file, in_path)
        elif html_content and html_content.strip():
            in_path.write_text(html_content, encoding="utf-8")
        else:
            raise HTTPException(status_code=400, detail="Sube un archivo .html o escribe código HTML.")

        cmd = [
            soffice_bin,
            "--headless",
            "--nologo",
            "--nodefault",
            "--nofirststartwizard",
            f"-env:UserInstallation=file://{profile_dir}",
            "--convert-to",
            "pdf",
            "--outdir",
            str(out_dir),
            str(in_path),
        ]
        proc = subprocess.run(cmd, capture_output=True, text=True, timeout=90)
        pdfs = list(out_dir.glob("*.pdf"))
        if proc.returncode != 0 or not pdfs:
            raise HTTPException(status_code=500, detail="No se pudo renderizar el HTML a PDF.")

        return FileResponse(
            path=pdfs[0],
            media_type="application/pdf",
            filename=f"{stem}.pdf",
            headers={"X-Engine-Used": "libreoffice-html"},
            background=BackgroundTask(shutil.rmtree, tmp_dir, ignore_errors=True),
        )
    except HTTPException:
        shutil.rmtree(tmp_dir, ignore_errors=True)
        raise
    except Exception as exc:
        shutil.rmtree(tmp_dir, ignore_errors=True)
        raise HTTPException(status_code=500, detail=f"Error al convertir HTML a PDF: {exc}")


@app.post("/api/pdf-to-markdown")
async def pdf_to_markdown(file: UploadFile = File(...)):
    import pymupdf4llm

    tmp_dir = Path(tempfile.mkdtemp(prefix="claropdf_md_"))
    try:
        stem = sanitize_stem(file.filename)
        in_path = tmp_dir / "input.pdf"
        await save_upload(file, in_path)

        md_text = pymupdf4llm.to_markdown(str(in_path))
        return {
            "filename": f"{stem}.md",
            "markdown": md_text or "",
        }
    except HTTPException:
        raise
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"Error al convertir PDF a Markdown: {exc}")
    finally:
        shutil.rmtree(tmp_dir, ignore_errors=True)


@app.get("/api/sample-xlsx")
def sample_xlsx():
    from openpyxl import Workbook
    from openpyxl.styles import Font

    tmp_dir = Path(tempfile.mkdtemp(prefix="claropdf_sxlsx_"))
    out_path = tmp_dir / "Presupuesto-Trimestral-Ejemplo.xlsx"
    wb = Workbook()
    ws = wb.active
    ws.title = "Presupuesto Q4"
    rows = [
        ["Concepto", "Categoría", "Unidades", "Costo Unit. (USD)", "Total (USD)"],
        ["Infraestructura Cloud", "Operaciones", 3, 45, 135],
        ["Dominio y SSL", "Infraestructura", 1, 18, 18],
        ["Diseño UI / UX", "Producto", 20, 35, 700],
        ["Pruebas QA", "Calidad", 10, 30, 300],
    ]
    for r_idx, row in enumerate(rows, start=1):
        ws.append(row)
        if r_idx == 1:
            for cell in ws[1]:
                cell.font = Font(bold=True)
    for col in ws.columns:
        ws.column_dimensions[col[0].column_letter].width = 22
    wb.save(out_path)
    return FileResponse(
        path=out_path,
        media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        filename="Presupuesto-Trimestral-Ejemplo.xlsx",
        background=BackgroundTask(shutil.rmtree, tmp_dir, ignore_errors=True),
    )


@app.get("/api/sample-pptx")
def sample_pptx():
    from pptx import Presentation

    tmp_dir = Path(tempfile.mkdtemp(prefix="claropdf_spptx_"))
    out_path = tmp_dir / "Presentacion-Producto-Ejemplo.pptx"
    prs = Presentation()
    s1 = prs.slides.add_slide(prs.slide_layouts[0])
    s1.shapes.title.text = "ClaroPDF — Presentación de Ejemplo"
    s1.placeholders[1].text = "Conversión de PowerPoint (.pptx) a PDF 100% libre y sin marcas de agua"

    s2 = prs.slides.add_slide(prs.slide_layouts[1])
    s2.shapes.title.text = "Ventajas clave"
    tf = s2.placeholders[1].text_frame
    tf.text = "Conversión fiel con LibreOffice Headless"
    for line in [
        "Soporte completo para Word, Excel y PowerPoint",
        "Eliminación automática de archivos temporales",
        "Cero marcas de agua en los documentos finales",
    ]:
        p = tf.add_paragraph()
        p.text = line

    prs.save(out_path)
    return FileResponse(
        path=out_path,
        media_type="application/vnd.openxmlformats-officedocument.presentationml.presentation",
        filename="Presentacion-Producto-Ejemplo.pptx",
        background=BackgroundTask(shutil.rmtree, tmp_dir, ignore_errors=True),
    )


@app.post("/api/extract-images")
async def extract_images(file: UploadFile = File(...)):
    import zipfile
    import pymupdf

    tmp_dir = Path(tempfile.mkdtemp(prefix="claropdf_ximg_"))
    try:
        stem = sanitize_stem(file.filename)
        in_path = tmp_dir / "input.pdf"
        zip_path = tmp_dir / f"{stem}-imagenes-extraidas.zip"
        await save_upload(file, in_path)

        pdf = pymupdf.open(in_path)
        seen_xrefs = set()
        extracted = []

        for page_idx, page in enumerate(pdf, start=1):
            for img_idx, img_info in enumerate(page.get_images(full=True), start=1):
                xref = img_info[0]
                if xref in seen_xrefs:
                    continue
                seen_xrefs.add(xref)
                base_img = pdf.extract_image(xref)
                if not base_img or not base_img.get("image"):
                    continue
                ext = base_img.get("ext", "png")
                img_name = f"pagina-{page_idx:02d}-img-{img_idx:02d}.{ext}"
                extracted.append((img_name, base_img["image"]))

        pdf.close()

        if not extracted:
            raise HTTPException(
                status_code=404,
                detail="Este PDF no contiene imágenes incrustadas (solo texto o vectores). Usa 'PDF a JPG' para exportar páginas completas.",
            )

        with zipfile.ZipFile(zip_path, "w", zipfile.ZIP_DEFLATED) as zf:
            for name, raw_bytes in extracted:
                zf.writestr(name, raw_bytes)

        return FileResponse(
            path=zip_path,
            media_type="application/zip",
            filename=f"{stem}-imagenes-extraidas.zip",
            headers={
                "X-Engine-Used": "pymupdf-extract-images",
                "X-Rows-Extracted": str(len(extracted)),
            },
            background=BackgroundTask(shutil.rmtree, tmp_dir, ignore_errors=True),
        )
    except HTTPException:
        shutil.rmtree(tmp_dir, ignore_errors=True)
        raise
    except Exception as exc:
        shutil.rmtree(tmp_dir, ignore_errors=True)
        raise HTTPException(status_code=500, detail=f"Error al extraer imágenes: {exc}")


@app.post("/api/grayscale")
async def pdf_to_grayscale(file: UploadFile = File(...)):
    gs_bin = shutil.which("gs")
    if not gs_bin:
        raise HTTPException(status_code=503, detail="Ghostscript no está disponible en el servidor.")

    tmp_dir = Path(tempfile.mkdtemp(prefix="claropdf_gray_"))
    try:
        stem = sanitize_stem(file.filename)
        in_path = tmp_dir / "input.pdf"
        out_path = tmp_dir / f"{stem}-gris.pdf"
        await save_upload(file, in_path)

        cmd = [
            gs_bin,
            "-sDEVICE=pdfwrite",
            "-dCompatibilityLevel=1.5",
            "-sColorConversionStrategy=Gray",
            "-dProcessColorModel=/DeviceGray",
            "-dNOPAUSE",
            "-dQUIET",
            "-dBATCH",
            f"-sOutputFile={out_path}",
            str(in_path),
        ]
        proc = subprocess.run(cmd, capture_output=True, text=True, timeout=90)
        if proc.returncode != 0 or not out_path.exists():
            raise HTTPException(status_code=500, detail="No se pudo convertir el PDF a escala de grises.")

        return FileResponse(
            path=out_path,
            media_type="application/pdf",
            filename=f"{stem}-gris.pdf",
            headers={"X-Engine-Used": "ghostscript-gray"},
            background=BackgroundTask(shutil.rmtree, tmp_dir, ignore_errors=True),
        )
    except HTTPException:
        shutil.rmtree(tmp_dir, ignore_errors=True)
        raise
    except Exception as exc:
        shutil.rmtree(tmp_dir, ignore_errors=True)
        raise HTTPException(status_code=500, detail=f"Error al convertir a escala de grises: {exc}")



