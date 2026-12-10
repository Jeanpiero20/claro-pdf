# ClaroPDF — Laravel 12 + React/Vite (37 Herramientas PDF, OCR y Nitro Pro)

Suite completa de **37 herramientas PDF, Office, OCR y Nitro Pro**, **100% libre y sin marcas de agua**, construida completamente sobre **Laravel 12** (`routes/web.php`, `routes/api.php`, `app/Http/Controllers/PdfToolController.php`, Blade + Vite/React).

## Cómo ejecutarlo en tu PC Windows (Laragon / XAMPP / Artisan)

### Paso 1 — Instala dependencias (solo la primera vez)
```powershell
composer install
copy .env.example .env
php artisan key:generate
npm install
npm run build
```

### Paso 2 — Abre la aplicación
- **Con `composer run serve` (recomendado — ya incluye límite de 64 MB para PDFs):**
  ```powershell
  composer run serve
  ```
  Abre `http://127.0.0.1:8000` en tu navegador. *(No necesitas crear base de datos ni ejecutar migraciones: `.env.example` ya viene configurado con `SESSION_DRIVER=file` y `CACHE_STORE=file`.)*
- **Con Laragon / XAMPP:** coloca el proyecto en `C:\laragon\www\claro-pdf` (o apunta Apache a `public/`) y abre `http://claro-pdf.test`. `public/.htaccess` y `public/.user.ini` ya suben el límite de subida a 64 MB automáticamente.
- **Para desarrollar editando React en vivo:** corre `npm run dev` en una segunda terminal junto a `composer run serve` (o usa `composer run dev`).

### Paso 3 (Opcional) — Activar motores Pro en Windows
Las **~25 herramientas del navegador** (*Editar PDF directo, Ordenar, Unir, Dividir, Firmar, Censurar, Recortar, Bates, Encabezado/Pie, N-up, Metadatos, Aplanar, JPG ↔ PDF, Extraer Texto, Comparar*) funcionan **de inmediato sin instalar nada más**.

Para activar también **Word/Excel/PPT ↔ PDF, Ghostscript Pro, OCR a Excel y Cifrado AES-256** en Windows, tienes 2 opciones:
1. **Con Docker Desktop (1 comando, todo preinstalado):**
   ```powershell
   docker compose up --build
   ```
   y abre `http://localhost:8000`.
2. **Nativo en Windows (sin Docker):** instala [LibreOffice](https://www.libreoffice.org/), [Ghostscript](https://www.ghostscript.com/), [qpdf](https://qpdf.sourceforge.io/), [Tesseract OCR](https://github.com/UB-Mannheim/tesseract/wiki) y Python (`pip install -r scripts/requirements.txt`). Si alguno no está en el PATH, indica su ruta en `.env`:
   ```env
   CLAROPDF_SOFFICE_BIN="C:\Program Files\LibreOffice\program\soffice.exe"
   CLAROPDF_GS_BIN="C:\Program Files\gs\gs10.04.0\bin\gswin64c.exe"
   CLAROPDF_QPDF_BIN="C:\Program Files\qpdf\bin\qpdf.exe"
   CLAROPDF_TESSERACT_BIN="C:\Program Files\Tesseract-OCR\tesseract.exe"
   ```
