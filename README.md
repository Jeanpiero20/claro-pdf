# ClaroPDF — Suite completa de 37 herramientas PDF, OCR y Nitro Pro (100% libre y sin marcas de agua)

Aplicación web híbrida estilo **iLovePDF + Nitro PDF Pro** con **37 herramientas funcionales**, **tema claro/oscuro**, **multi-idioma (ES/EN)** y **SEO dinámico por herramienta**.

## Herramientas incluidas

### Ordenar PDF (5)
- **Unir PDF**, **Dividir PDF**, **Ordenar PDF** (arrastrar, salto directo *Ir a #N*, invertir orden Z→A, insertar páginas de otro PDF), **Rotar PDF**, **Escanea a PDF** (cámara o fotos con filtro B/N).

### Optimizar PDF (3)
- **Comprimir PDF** (Ghostscript Pro con texto vectorial intacto + modo local), **OCR PDF** (Tesseract 5 en Español e Inglés), **Reparar PDF** (`qpdf` + Ghostscript).

### Convertir PDF (13)
- **PDF a Word (`.docx`)**, **PDF a PowerPoint (`.pptx`)**, **PDF a Excel (`.xlsx`)** (con OCR automático si viene escaneado), **PDF Imagen a Excel (OCR)**, **PDF a PDF/A** (ISO PDF/A-2b), **PDF a JPG / PNG**, **PDF a Markdown (`.md`)**, **Extraer Texto (`.txt`)**.
- **Word a PDF**, **PowerPoint a PDF**, **Excel a PDF**, **JPG / PNG a PDF**, **HTML a PDF**.

### Editar y Seguridad PDF (8)
- **Editar PDF** (edición directa haciendo clic sobre el texto existente, *Buscar y Reemplazar* en todo el PDF, textos nuevos, resaltados y corrector), **Números de página**, **Recortar PDF**.
- **Firmar PDF** (dibujar, escribir o subir imagen), **Proteger PDF** (AES-256), **Desbloquear PDF**, **Censurar PDF** (tachado permanente), **Comparar PDF** (lado a lado + diff de texto).

### Avanzado / Nitro Pro (8)
- **Crear PDF desde cero** (documento con texto o cuadernos rayados/cuadriculados/en blanco), **Encabezado y Pie** (6 zonas con `{pagina}`, `{total}`, `{fecha}`), **Numeración Bates** (legal/archivo), **Propiedades y Metadatos** (editar o anonimizar), **Páginas por Hoja (N-up: 2 o 4 en 1)**, **Aplanar PDF (Flatten)**, **Extraer Imágenes del PDF** (calidad original en ZIP) y **Escala de Grises (B/N)**.

---

## Cómo ejecutarlo en tu computadora

### Opción 1: Completo (las 37 herramientas con Docker Desktop)
Requiere [Docker Desktop](https://www.docker.com/products/docker-desktop/). En la carpeta del proyecto ejecuta:

```bash
docker compose up --build
```

Luego abre `http://localhost:8080` en tu navegador.

### Opción 2: Modo rápido solo Frontend (herramientas en navegador con Node.js 18+)
```bash
npm install
npm run dev
```

Luego abre la URL local que muestre Vite (normalmente `http://localhost:5173`).

### Opción 3: Desarrollo completo (Frontend + Backend FastAPI sin Docker)
```bash
# 1. Backend (requiere Python 3.11+, Ghostscript, qpdf, LibreOffice y Tesseract)
python -m venv backend/.venv
backend/.venv/bin/pip install -r backend/requirements.txt
backend/.venv/bin/uvicorn main:app --app-dir backend --reload --port 8000

# 2. Frontend (en otra terminal)
npm install
npm run dev
```
