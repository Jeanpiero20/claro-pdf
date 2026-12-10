<?php

namespace App\Http\Controllers;

use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\File;
use Illuminate\Support\Facades\Log;
use Illuminate\Support\Facades\Process;
use Illuminate\Support\Str;
use Symfony\Component\HttpFoundation\BinaryFileResponse;

class PdfToolController extends Controller
{
    private const ALLOWED_OFFICE_EXTS = [
        'doc', 'docx', 'xls', 'xlsx', 'ppt', 'pptx', 'odt', 'ods', 'odp', 'rtf',
    ];

    /**
     * Report server health and which native Pro engines are installed on this machine.
     * Cached for 5 minutes (pass ?refresh=1 to force re-probing binaries).
     */
    public function health(Request $request): JsonResponse
    {
        $cacheKey = 'claropdf.health.engines';
        if ($request->boolean('refresh')) {
            Cache::forget($cacheKey);
        }

        $engines = Cache::remember($cacheKey, now()->addMinutes(5), fn () => $this->detectEngines());

        return response()->json([
            'status' => 'ok',
            'runtime' => 'laravel-php',
            'maxUploadMb' => config('claropdf.max_upload_mb', 50),
            'engines' => $engines,
        ]);
    }

    /**
     * Compress PDF using Ghostscript (preserves searchable vector text).
     */
    public function compress(Request $request): BinaryFileResponse|JsonResponse
    {
        $gs = $this->findBinary('gs');
        if (! $gs) {
            return $this->error('Ghostscript no está instalado en este servidor.', 503);
        }

        $this->validatePdfUpload($request);
        $upload = $request->file('file');
        $level = $request->input('level', 'recommended');

        $presetMap = [
            'extreme' => '/screen',
            'recommended' => '/ebook',
            'basic' => '/printer',
        ];
        $pdfSetting = $presetMap[$level] ?? '/ebook';

        $tmpDir = $this->makeTempDir('gs');
        $inPath = $tmpDir.DIRECTORY_SEPARATOR.'input.pdf';
        $outPath = $tmpDir.DIRECTORY_SEPARATOR.'output.pdf';
        $upload->move($tmpDir, 'input.pdf');
        $originalSize = filesize($inPath) ?: 0;

        $result = Process::timeout(90)->run([
            $gs,
            '-sDEVICE=pdfwrite',
            '-dCompatibilityLevel=1.5',
            '-dPDFSETTINGS='.$pdfSetting,
            '-dNOPAUSE',
            '-dQUIET',
            '-dBATCH',
            '-dDetectDuplicateImages=true',
            '-dCompressFonts=true',
            '-sOutputFile='.$outPath,
            $inPath,
        ]);

        if (! $result->successful() || ! file_exists($outPath)) {
            return $this->error('Ghostscript no pudo comprimir este archivo PDF.', 500);
        }

        $outSize = filesize($outPath) ?: 0;
        $finalPath = $outSize < $originalSize ? $outPath : $inPath;
        $finalSize = filesize($finalPath) ?: 0;
        $filename = $this->sanitizeStem($upload->getClientOriginalName()).'-comprimido.pdf';

        return $this->downloadFile($finalPath, $filename, 'application/pdf', [
            'X-Original-Size' => (string) $originalSize,
            'X-Output-Size' => (string) $finalSize,
            'X-Engine-Used' => 'laravel-ghostscript',
        ]);
    }

    /**
     * Convert Word / Excel / PowerPoint / ODT / RTF to PDF using LibreOffice Headless.
     */
    public function officeToPdf(Request $request): BinaryFileResponse|JsonResponse
    {
        $soffice = $this->findBinary('soffice');
        if (! $soffice) {
            return $this->error('LibreOffice no está instalado en este servidor.', 503);
        }

        $request->validate(
            ['file' => 'required|file|max:'.$this->maxUploadKb()],
            ['file.max' => 'El archivo supera el límite máximo permitido ('.config('claropdf.max_upload_mb', 50).' MB).']
        );
        $upload = $request->file('file');
        $ext = strtolower($upload->getClientOriginalExtension());
        if (! in_array($ext, self::ALLOWED_OFFICE_EXTS, true)) {
            return $this->error("Formato no soportado (.{$ext}). Usa Word, Excel, PowerPoint, ODT/ODS/ODP o RTF.", 400);
        }

        $tmpDir = $this->makeTempDir('lo');
        $stem = $this->sanitizeStem($upload->getClientOriginalName());
        $inPath = $tmpDir.DIRECTORY_SEPARATOR."{$stem}.{$ext}";
        $outDir = $tmpDir.DIRECTORY_SEPARATOR.'out';
        $profileDir = $tmpDir.DIRECTORY_SEPARATOR.'profile';
        File::ensureDirectoryExists($outDir);
        $upload->move($tmpDir, "{$stem}.{$ext}");

        $profileUrl = 'file:///'.ltrim(str_replace('\\', '/', $profileDir), '/');
        $result = Process::timeout(120)->run([
            $soffice,
            '--headless',
            '--nologo',
            '--nodefault',
            '--nofirststartwizard',
            '-env:UserInstallation='.$profileUrl,
            '--convert-to',
            'pdf',
            '--outdir',
            $outDir,
            $inPath,
        ]);

        $pdfs = glob($outDir.DIRECTORY_SEPARATOR.'*.pdf') ?: [];
        if (! $result->successful() || empty($pdfs)) {
            return $this->error('LibreOffice no pudo convertir este documento a PDF.', 500);
        }

        return $this->downloadFile($pdfs[0], "{$stem}.pdf", 'application/pdf', [
            'X-Engine-Used' => 'laravel-libreoffice',
        ]);
    }

    /**
     * Convert raw HTML code or uploaded .html file to PDF via LibreOffice Headless.
     * Sanitizes dangerous tags and local/loopback URI schemes before rendering.
     */
    public function htmlToPdf(Request $request): BinaryFileResponse|JsonResponse
    {
        $soffice = $this->findBinary('soffice');
        if (! $soffice) {
            return $this->error('LibreOffice no está instalado en este servidor.', 503);
        }

        $tmpDir = $this->makeTempDir('html');
        $outDir = $tmpDir.DIRECTORY_SEPARATOR.'out';
        $profileDir = $tmpDir.DIRECTORY_SEPARATOR.'profile';
        File::ensureDirectoryExists($outDir);

        $stem = $this->sanitizeStem($request->input('title', 'documento-web'));
        $inPath = $tmpDir.DIRECTORY_SEPARATOR."{$stem}.html";

        if ($request->hasFile('file')) {
            $request->validate(
                ['file' => 'required|file|mimes:html,htm,txt|max:5120'],
                ['file.max' => 'El archivo HTML no puede superar los 5 MB.']
            );
            $upload = $request->file('file');
            $stem = $this->sanitizeStem($upload->getClientOriginalName());
            $inPath = $tmpDir.DIRECTORY_SEPARATOR."{$stem}.html";
            $rawHtml = (string) file_get_contents($upload->getRealPath());
            file_put_contents($inPath, $this->sanitizeHtmlForPdf($rawHtml));
        } else {
            $html = (string) $request->input('html_content', '');
            if (trim($html) === '') {
                return $this->error('Sube un archivo .html o escribe código HTML.', 400);
            }
            if (strlen($html) > 2 * 1024 * 1024) {
                return $this->error('El contenido HTML supera el límite de 2 MB.', 413);
            }
            file_put_contents($inPath, $this->sanitizeHtmlForPdf($html));
        }

        $profileUrl = 'file:///'.ltrim(str_replace('\\', '/', $profileDir), '/');
        $result = Process::timeout(90)->run([
            $soffice,
            '--headless',
            '--nologo',
            '--nodefault',
            '--nofirststartwizard',
            '-env:UserInstallation='.$profileUrl,
            '--convert-to',
            'pdf',
            '--outdir',
            $outDir,
            $inPath,
        ]);

        $pdfs = glob($outDir.DIRECTORY_SEPARATOR.'*.pdf') ?: [];
        if (! $result->successful() || empty($pdfs)) {
            return $this->error('No se pudo convertir el HTML a PDF.', 500);
        }

        return $this->downloadFile($pdfs[0], "{$stem}.pdf", 'application/pdf', [
            'X-Engine-Used' => 'laravel-libreoffice-html',
        ]);
    }

    /**
     * Protect PDF with AES-256 encryption using qpdf.
     */
    public function protect(Request $request): BinaryFileResponse|JsonResponse
    {
        $qpdf = $this->findBinary('qpdf');
        if (! $qpdf) {
            return $this->error('qpdf no está instalado en este servidor.', 503);
        }

        $this->validatePdfUpload($request, ['password' => 'required|string|min:3']);
        $upload = $request->file('file');
        $password = trim((string) $request->input('password'));
        $allowPrint = filter_var($request->input('allow_print', true), FILTER_VALIDATE_BOOLEAN);

        $tmpDir = $this->makeTempDir('prot');
        $stem = $this->sanitizeStem($upload->getClientOriginalName());
        $inPath = $tmpDir.DIRECTORY_SEPARATOR.'input.pdf';
        $outPath = $tmpDir.DIRECTORY_SEPARATOR."{$stem}-protegido.pdf";
        $upload->move($tmpDir, 'input.pdf');

        $result = Process::timeout(60)->run([
            $qpdf,
            '--encrypt',
            $password,
            $password,
            '256',
            '--print='.($allowPrint ? 'full' : 'none'),
            '--modify=none',
            '--',
            $inPath,
            $outPath,
        ]);

        if (! in_array($result->exitCode(), [0, 3], true) || ! file_exists($outPath)) {
            return $this->error('No se pudo cifrar el PDF. Verifica que no esté ya bloqueado.', 400);
        }

        return $this->downloadFile($outPath, "{$stem}-protegido.pdf", 'application/pdf', [
            'X-Engine-Used' => 'laravel-qpdf-aes256',
        ]);
    }

    /**
     * Unlock a password-protected PDF using qpdf.
     */
    public function unlock(Request $request): BinaryFileResponse|JsonResponse
    {
        $qpdf = $this->findBinary('qpdf');
        if (! $qpdf) {
            return $this->error('qpdf no está instalado en este servidor.', 503);
        }

        $this->validatePdfUpload($request);
        $upload = $request->file('file');
        $password = (string) $request->input('password', '');

        $tmpDir = $this->makeTempDir('unlk');
        $stem = $this->sanitizeStem($upload->getClientOriginalName());
        $inPath = $tmpDir.DIRECTORY_SEPARATOR.'input.pdf';
        $outPath = $tmpDir.DIRECTORY_SEPARATOR."{$stem}-desbloqueado.pdf";
        $upload->move($tmpDir, 'input.pdf');

        $result = Process::timeout(60)->run([
            $qpdf,
            '--password='.$password,
            '--decrypt',
            $inPath,
            $outPath,
        ]);

        if (! in_array($result->exitCode(), [0, 3], true) || ! file_exists($outPath)) {
            if (str_contains(strtolower($result->errorOutput()), 'invalid password')) {
                return $this->error('Contraseña incorrecta para este PDF.', 401);
            }

            return $this->error('No se pudo desbloquear este archivo PDF.', 400);
        }

        return $this->downloadFile($outPath, "{$stem}-desbloqueado.pdf", 'application/pdf', [
            'X-Engine-Used' => 'laravel-qpdf',
        ]);
    }

    /**
     * Convert PDF to ISO PDF/A-2b using Ghostscript.
     */
    public function pdfToPdfa(Request $request): BinaryFileResponse|JsonResponse
    {
        $gs = $this->findBinary('gs');
        if (! $gs) {
            return $this->error('Ghostscript no está instalado en este servidor.', 503);
        }

        $this->validatePdfUpload($request);
        $upload = $request->file('file');
        $tmpDir = $this->makeTempDir('pdfa');
        $stem = $this->sanitizeStem($upload->getClientOriginalName());
        $inPath = $tmpDir.DIRECTORY_SEPARATOR.'input.pdf';
        $outPath = $tmpDir.DIRECTORY_SEPARATOR."{$stem}-pdfa.pdf";
        $upload->move($tmpDir, 'input.pdf');

        $result = Process::timeout(90)->run([
            $gs,
            '-dPDFA=2',
            '-dBATCH',
            '-dNOPAUSE',
            '-dQUIET',
            '-sColorConversionStrategy=RGB',
            '-sDEVICE=pdfwrite',
            '-dPDFACompatibilityPolicy=1',
            '-sOutputFile='.$outPath,
            $inPath,
        ]);

        if (! $result->successful() || ! file_exists($outPath)) {
            return $this->error('Ghostscript no pudo convertir el archivo a PDF/A.', 500);
        }

        return $this->downloadFile($outPath, "{$stem}-pdfa.pdf", 'application/pdf', [
            'X-Engine-Used' => 'laravel-ghostscript-pdfa2',
        ]);
    }

    /**
     * Repair damaged PDF using qpdf + Ghostscript fallback.
     */
    public function repair(Request $request): BinaryFileResponse|JsonResponse
    {
        $qpdf = $this->findBinary('qpdf');
        $gs = $this->findBinary('gs');
        if (! $qpdf && ! $gs) {
            return $this->error('No hay motores de reparación instalados (qpdf/Ghostscript).', 503);
        }

        $this->validatePdfUpload($request);
        $upload = $request->file('file');
        $tmpDir = $this->makeTempDir('rep');
        $stem = $this->sanitizeStem($upload->getClientOriginalName());
        $inPath = $tmpDir.DIRECTORY_SEPARATOR.'input.pdf';
        $outPath = $tmpDir.DIRECTORY_SEPARATOR."{$stem}-reparado.pdf";
        $upload->move($tmpDir, 'input.pdf');

        $repaired = false;
        if ($qpdf) {
            $res = Process::timeout(90)->run([$qpdf, '--warning-exit-0', '--linearize', $inPath, $outPath]);
            $repaired = in_array($res->exitCode(), [0, 3], true) && file_exists($outPath) && filesize($outPath) > 0;
        }
        if (! $repaired && $gs) {
            $res = Process::timeout(90)->run([
                $gs, '-o', $outPath, '-sDEVICE=pdfwrite', '-dPDFSETTINGS=/prepress',
                '-dNOPAUSE', '-dQUIET', '-dBATCH', $inPath,
            ]);
            $repaired = $res->successful() && file_exists($outPath) && filesize($outPath) > 0;
        }

        if (! $repaired) {
            return $this->error('El PDF está demasiado dañado o cifrado para reconstruirse.', 400);
        }

        return $this->downloadFile($outPath, "{$stem}-reparado.pdf", 'application/pdf');
    }

    /**
     * Convert color PDF to print-ready Grayscale using Ghostscript.
     */
    public function grayscale(Request $request): BinaryFileResponse|JsonResponse
    {
        $gs = $this->findBinary('gs');
        if (! $gs) {
            return $this->error('Ghostscript no está instalado en este servidor.', 503);
        }

        $this->validatePdfUpload($request);
        $upload = $request->file('file');
        $tmpDir = $this->makeTempDir('gray');
        $stem = $this->sanitizeStem($upload->getClientOriginalName());
        $inPath = $tmpDir.DIRECTORY_SEPARATOR.'input.pdf';
        $outPath = $tmpDir.DIRECTORY_SEPARATOR."{$stem}-gris.pdf";
        $upload->move($tmpDir, 'input.pdf');

        $result = Process::timeout(90)->run([
            $gs,
            '-sDEVICE=pdfwrite',
            '-dCompatibilityLevel=1.5',
            '-sColorConversionStrategy=Gray',
            '-dProcessColorModel=/DeviceGray',
            '-dNOPAUSE',
            '-dQUIET',
            '-dBATCH',
            '-sOutputFile='.$outPath,
            $inPath,
        ]);

        if (! $result->successful() || ! file_exists($outPath)) {
            return $this->error('No se pudo convertir el PDF a escala de grises.', 500);
        }

        return $this->downloadFile($outPath, "{$stem}-gris.pdf", 'application/pdf');
    }

    /**
     * Apply Tesseract OCR via ocrmypdf so scanned PDFs become searchable.
     */
    public function ocr(Request $request): BinaryFileResponse|JsonResponse
    {
        $python = $this->findBinary('python');
        if (! $python || ! $this->findBinary('tesseract')) {
            return $this->error('Tesseract OCR y ocrmypdf no están instalados en este servidor.', 503);
        }

        $this->validatePdfUpload($request);
        $upload = $request->file('file');
        $lang = in_array($request->input('language'), ['spa', 'eng', 'spa+eng'], true)
            ? $request->input('language')
            : 'spa';
        $deskew = filter_var($request->input('deskew', true), FILTER_VALIDATE_BOOLEAN);
        $forceOcr = filter_var($request->input('force_ocr', false), FILTER_VALIDATE_BOOLEAN);

        $tmpDir = $this->makeTempDir('ocr');
        $stem = $this->sanitizeStem($upload->getClientOriginalName());
        $inPath = $tmpDir.DIRECTORY_SEPARATOR.'input.pdf';
        $outPath = $tmpDir.DIRECTORY_SEPARATOR."{$stem}-ocr.pdf";
        $upload->move($tmpDir, 'input.pdf');

        $cmd = [$python, '-m', 'ocrmypdf', '-l', $lang, '--output-type', 'pdf', '--optimize', '1'];
        if ($deskew) {
            $cmd[] = '--deskew';
        }
        $cmd[] = $forceOcr ? '--force-ocr' : '--skip-text';
        $cmd[] = $inPath;
        $cmd[] = $outPath;

        $result = Process::timeout(180)->env($this->subprocessEnv())->run($cmd);
        if (! $result->successful() || ! file_exists($outPath)) {
            Log::warning('ClaroPDF OCR failed', ['stderr' => trim($result->errorOutput())]);

            return $this->error('No se pudo completar el OCR del PDF. Verifica que el archivo no esté cifrado y que el idioma de Tesseract esté instalado.', 500);
        }

        return $this->downloadFile($outPath, "{$stem}-ocr.pdf", 'application/pdf');
    }

    /**
     * Convert PDF to editable Word (.docx) using Python CLI worker (pdf2docx).
     */
    public function pdfToWord(Request $request): BinaryFileResponse|JsonResponse
    {
        return $this->runWorkerFileConversion(
            $request,
            'pdf-to-word',
            'docx',
            'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
        );
    }

    /**
     * Convert PDF to PowerPoint (.pptx) using Python CLI worker.
     */
    public function pdfToPpt(Request $request): BinaryFileResponse|JsonResponse
    {
        return $this->runWorkerFileConversion(
            $request,
            'pdf-to-ppt',
            'pptx',
            'application/vnd.openxmlformats-officedocument.presentationml.presentation'
        );
    }

    /**
     * Convert PDF (native or scanned image via OCR) to Excel (.xlsx).
     */
    public function pdfToExcel(Request $request): BinaryFileResponse|JsonResponse
    {
        $python = $this->findBinary('python');
        if (! $python) {
            return $this->error('Python + PyMuPDF/OpenPyXL no están instalados en este servidor.', 503);
        }

        $this->validatePdfUpload($request);
        $upload = $request->file('file');
        $useOcr = (string) $request->input('use_ocr', 'auto');
        $lang = (string) $request->input('language', 'spa');

        $tmpDir = $this->makeTempDir('xls');
        $stem = $this->sanitizeStem($upload->getClientOriginalName());
        $inPath = $tmpDir.DIRECTORY_SEPARATOR.'input.pdf';
        $outPath = $tmpDir.DIRECTORY_SEPARATOR."{$stem}.xlsx";
        $upload->move($tmpDir, 'input.pdf');

        $result = Process::timeout(180)->env($this->subprocessEnv())->run([
            $python,
            base_path('scripts/pdf_worker.py'),
            'pdf-to-excel',
            $inPath,
            $outPath,
            $useOcr,
            $lang,
        ]);

        if (! $result->successful() || ! file_exists($outPath)) {
            Log::warning('ClaroPDF pdf-to-excel failed', ['stderr' => trim($result->errorOutput())]);

            return $this->error('No se pudo convertir el PDF a Excel. Verifica que el archivo no esté dañado o cifrado.', 500);
        }

        $meta = json_decode(trim($result->output()), true) ?: [];

        return $this->downloadFile(
            $outPath,
            "{$stem}.xlsx",
            'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
            [
                'X-Ocr-Applied' => ! empty($meta['ocr_applied']) ? 'true' : 'false',
                'X-Rows-Extracted' => (string) ($meta['rows'] ?? 0),
            ]
        );
    }

    /**
     * Convert PDF to structured Markdown (.md).
     */
    public function pdfToMarkdown(Request $request): JsonResponse
    {
        $python = $this->findBinary('python');
        if (! $python) {
            return $this->error('Python + pymupdf4llm no están instalados en este servidor.', 503);
        }

        $this->validatePdfUpload($request);
        $upload = $request->file('file');
        $tmpDir = $this->makeTempDir('md');
        $stem = $this->sanitizeStem($upload->getClientOriginalName());
        $inPath = $tmpDir.DIRECTORY_SEPARATOR.'input.pdf';
        $upload->move($tmpDir, 'input.pdf');

        $result = Process::timeout(90)->env($this->subprocessEnv())->run([
            $python,
            base_path('scripts/pdf_worker.py'),
            'pdf-to-markdown',
            $inPath,
        ]);

        if (! $result->successful()) {
            return $this->error('No se pudo convertir el PDF a Markdown.', 500);
        }

        return response()->json([
            'filename' => "{$stem}.md",
            'markdown' => $result->output(),
        ]);
    }

    /**
     * Extract embedded original images from a PDF as a .zip archive.
     */
    public function extractImages(Request $request): BinaryFileResponse|JsonResponse
    {
        $python = $this->findBinary('python');
        if (! $python) {
            return $this->error('Python + PyMuPDF no están instalados en este servidor.', 503);
        }

        $this->validatePdfUpload($request);
        $upload = $request->file('file');
        $tmpDir = $this->makeTempDir('ximg');
        $stem = $this->sanitizeStem($upload->getClientOriginalName());
        $inPath = $tmpDir.DIRECTORY_SEPARATOR.'input.pdf';
        $outPath = $tmpDir.DIRECTORY_SEPARATOR."{$stem}-imagenes-extraidas.zip";
        $upload->move($tmpDir, 'input.pdf');

        $result = Process::timeout(90)->env($this->subprocessEnv())->run([
            $python,
            base_path('scripts/pdf_worker.py'),
            'extract-images',
            $inPath,
            $outPath,
        ]);

        if ($result->exitCode() === 44) {
            return $this->error('Este PDF no contiene imágenes incrustadas. Usa "PDF a JPG" para exportar páginas completas.', 404);
        }
        if (! $result->successful() || ! file_exists($outPath)) {
            return $this->error('No se pudieron extraer imágenes de este PDF.', 500);
        }

        $meta = json_decode(trim($result->output()), true) ?: [];

        return $this->downloadFile($outPath, "{$stem}-imagenes-extraidas.zip", 'application/zip', [
            'X-Rows-Extracted' => (string) ($meta['count'] ?? 0),
        ]);
    }

    /**
     * Native format-preserving PDF text editing using PyMuPDF (transparent glyph removal + matched TrueType fonts).
     */
    public function editPdf(Request $request): BinaryFileResponse|JsonResponse
    {
        $python = $this->findBinary('python');
        if (! $python) {
            return $this->error('Python + PyMuPDF no están instalados en este servidor.', 503);
        }

        $this->validatePdfUpload($request, ['payload' => 'required|string|max:2000000']);

        $decoded = json_decode((string) $request->input('payload'), true);
        if (! is_array($decoded)) {
            return $this->error('El formato de cambios enviados no es válido.', 422);
        }

        $upload = $request->file('file');
        $tmpDir = $this->makeTempDir('editpdf');
        $stem = $this->sanitizeStem($upload->getClientOriginalName());
        $inPath = $tmpDir.DIRECTORY_SEPARATOR.'input.pdf';
        $outPath = $tmpDir.DIRECTORY_SEPARATOR."{$stem}-editado.pdf";
        $payloadPath = $tmpDir.DIRECTORY_SEPARATOR.'payload.json';

        $upload->move($tmpDir, 'input.pdf');
        file_put_contents($payloadPath, json_encode($decoded, JSON_UNESCAPED_UNICODE));

        $result = Process::timeout(120)->env($this->subprocessEnv())->run([
            $python,
            base_path('scripts/pdf_worker.py'),
            'edit-pdf',
            $inPath,
            $outPath,
            $payloadPath,
        ]);

        if (! $result->successful() || ! file_exists($outPath)) {
            Log::warning('ClaroPDF edit-pdf failed', ['stderr' => trim($result->errorOutput())]);

            return $this->error('No se pudieron aplicar las ediciones nativas al PDF.', 500);
        }

        return $this->downloadFile($outPath, "{$stem}-editado.pdf", 'application/pdf', [
            'X-Engine-Used' => 'laravel-pymupdf-native',
        ]);
    }

    public function sampleDocx(): BinaryFileResponse|JsonResponse
    {
        return $this->runWorkerSample(
            'sample-docx',
            'Propuesta-Proyecto-Ejemplo.docx',
            'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
        );
    }

    public function sampleXlsx(): BinaryFileResponse|JsonResponse
    {
        return $this->runWorkerSample(
            'sample-xlsx',
            'Presupuesto-Trimestral-Ejemplo.xlsx',
            'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
        );
    }

    public function samplePptx(): BinaryFileResponse|JsonResponse
    {
        return $this->runWorkerSample(
            'sample-pptx',
            'Presentacion-Producto-Ejemplo.pptx',
            'application/vnd.openxmlformats-officedocument.presentationml.presentation'
        );
    }

    public function sampleScannedPdf(): BinaryFileResponse|JsonResponse
    {
        return $this->runWorkerSample(
            'sample-scanned-pdf',
            'Factura-Escaneada-Ejemplo.pdf',
            'application/pdf'
        );
    }

    /* ==================== INTERNAL HELPERS ==================== */

    private function runWorkerFileConversion(
        Request $request,
        string $command,
        string $outExt,
        string $mime
    ): BinaryFileResponse|JsonResponse {
        $python = $this->findBinary('python');
        if (! $python) {
            return $this->error('Python y las librerías de scripts/requirements.txt no están instaladas.', 503);
        }

        $this->validatePdfUpload($request);
        $upload = $request->file('file');
        $tmpDir = $this->makeTempDir($outExt);
        $stem = $this->sanitizeStem($upload->getClientOriginalName());
        $inPath = $tmpDir.DIRECTORY_SEPARATOR.'input.pdf';
        $outPath = $tmpDir.DIRECTORY_SEPARATOR."{$stem}.{$outExt}";
        $upload->move($tmpDir, 'input.pdf');

        $result = Process::timeout(150)->env($this->subprocessEnv())->run([
            $python,
            base_path('scripts/pdf_worker.py'),
            $command,
            $inPath,
            $outPath,
        ]);

        if (! $result->successful() || ! file_exists($outPath)) {
            Log::warning("ClaroPDF {$command} failed", ['stderr' => trim($result->errorOutput())]);

            return $this->error('No se pudo convertir el documento PDF. Verifica que no esté dañado o protegido.', 500);
        }

        return $this->downloadFile($outPath, "{$stem}.{$outExt}", $mime);
    }

    private function runWorkerSample(string $command, string $filename, string $mime): BinaryFileResponse|JsonResponse
    {
        $python = $this->findBinary('python');
        if (! $python) {
            return $this->error('Python no está disponible para generar el archivo de ejemplo.', 503);
        }

        $tmpDir = $this->makeTempDir('sample');
        $outPath = $tmpDir.DIRECTORY_SEPARATOR.$filename;

        $result = Process::timeout(30)->env($this->subprocessEnv())->run([
            $python,
            base_path('scripts/pdf_worker.py'),
            $command,
            $outPath,
        ]);

        if (! $result->successful() || ! file_exists($outPath)) {
            return $this->error('No se pudo generar el archivo de ejemplo.', 500);
        }

        return $this->downloadFile($outPath, $filename, $mime);
    }

    private function detectEngines(): array
    {
        $python = $this->findBinary('python');
        $pyCaps = $python ? $this->probePythonCapabilities($python) : [
            'pdf2docx' => false,
            'pptx' => false,
            'excel' => false,
            'markdown' => false,
            'ocr' => false,
            'pymupdf' => false,
        ];

        $hasTesseract = (bool) $this->findBinary('tesseract');

        return [
            'ghostscript' => (bool) $this->findBinary('gs'),
            'libreoffice' => (bool) $this->findBinary('soffice'),
            'qpdf' => (bool) $this->findBinary('qpdf'),
            'pdf2docx' => (bool) ($pyCaps['pdf2docx'] ?? false),
            'pptx' => (bool) ($pyCaps['pptx'] ?? false),
            'excel' => (bool) ($pyCaps['excel'] ?? false),
            'markdown' => (bool) ($pyCaps['markdown'] ?? false),
            'ocr' => $hasTesseract && ! empty($pyCaps['ocr']),
            'pymupdf' => (bool) ($pyCaps['pymupdf'] ?? false),
        ];
    }

    private function maxUploadKb(): int
    {
        return max(1, (int) config('claropdf.max_upload_mb', 50)) * 1024;
    }

    private function validatePdfUpload(Request $request, array $extraRules = []): void
    {
        $maxMb = (int) config('claropdf.max_upload_mb', 50);
        $request->validate(
            array_merge([
                'file' => 'required|file|mimes:pdf|max:'.$this->maxUploadKb(),
            ], $extraRules),
            [
                'file.required' => 'Debes seleccionar un archivo PDF.',
                'file.mimes' => 'El archivo debe tener formato PDF válido (.pdf).',
                'file.max' => "El archivo supera el límite máximo permitido ({$maxMb} MB).",
            ]
        );
    }

    /**
     * Strip dangerous executable tags and local/loopback SSRF URI schemes before
     * handing user HTML to LibreOffice Headless.
     */
    private function sanitizeHtmlForPdf(string $html): string
    {
        $clean = preg_replace(
            '#<(script|iframe|object|embed|applet|frame|frameset)\b[^>]*>.*?</\1>#is',
            '',
            $html
        ) ?? $html;
        $clean = preg_replace('#<(iframe|object|embed|applet|base)\b[^>]*/?>#is', '', $clean) ?? $clean;
        $clean = preg_replace('#<meta\b[^>]*http-equiv\s*=\s*["\']?refresh[^>]*>#is', '', $clean) ?? $clean;

        // Neutralize file://, php://, ftp://, javascript: and loopback/metadata SSRF references
        $clean = preg_replace(
            '#\b(src|href|action|data)\s*=\s*(["\'])\s*(?:file|php|ftp|gopher|jar|javascript|vbscript):[^"\']*\2#i',
            '$1=$2#$2',
            $clean
        ) ?? $clean;
        $clean = preg_replace(
            '#\b(src|href|action)\s*=\s*(["\'])\s*https?://(?:127\.0\.0\.1|localhost|0\.0\.0\.0|\[::1\]|169\.254\.169\.254)[^"\']*\2#i',
            '$1=$2#$2',
            $clean
        ) ?? $clean;
        $clean = preg_replace(
            '#url\(\s*["\']?\s*(?:file|php|ftp|javascript):[^)]*\)#i',
            'none',
            $clean
        ) ?? $clean;

        return $clean;
    }

    /**
     * Build subprocess environment with binary directories prepended to PATH so
     * tools like ocrmypdf reliably locate gswin64c/tesseract on Windows even when
     * configured only via .env (CLAROPDF_*_BIN).
     */
    private function subprocessEnv(): array
    {
        $extraDirs = [];
        foreach (['gs', 'tesseract', 'qpdf', 'soffice'] as $key) {
            $bin = $this->findBinary($key);
            if ($bin && (str_contains($bin, '/') || str_contains($bin, '\\'))) {
                $dir = dirname($bin);
                if (is_dir($dir)) {
                    $extraDirs[] = $dir;
                }
            }
        }

        $currentPath = getenv('PATH') ?: '';
        if (empty($extraDirs)) {
            return [];
        }

        $merged = implode(PATH_SEPARATOR, array_unique(array_filter(array_merge($extraDirs, [$currentPath]))));

        return ['PATH' => $merged];
    }

    private function makeTempDir(string $prefix): string
    {
        $dir = storage_path('app/tmp/claropdf_'.$prefix.'_'.Str::random(10));
        File::ensureDirectoryExists($dir);

        // Automatically wipe temporary workspace once response finishes streaming
        app()->terminating(function () use ($dir) {
            File::deleteDirectory($dir);
        });

        return $dir;
    }

    private function downloadFile(string $path, string $filename, string $mime, array $headers = []): BinaryFileResponse
    {
        return response()->download($path, $filename, array_merge([
            'Content-Type' => $mime,
            'Access-Control-Expose-Headers' => 'X-Original-Size, X-Output-Size, X-Engine-Used, X-Ocr-Applied, X-Rows-Extracted, Content-Disposition',
        ], $headers));
    }

    private function sanitizeStem(string $filename): string
    {
        $stem = pathinfo($filename, PATHINFO_FILENAME);
        $clean = preg_replace('/[^a-zA-Z0-9._-]+/', '-', $stem ?? '');
        $clean = trim((string) $clean, '-');

        return $clean !== '' ? $clean : 'documento';
    }

    private function error(string $message, int $status = 400): JsonResponse
    {
        return response()->json(['detail' => $message], $status);
    }

    /**
     * Cross-platform binary finder (Linux PATH + Windows Laragon/XAMPP/Program Files + .env override).
     */
    private function findBinary(string $key): ?string
    {
        $configured = config("claropdf.binaries.{$key}");
        if ($configured && file_exists($configured)) {
            return $configured;
        }

        if ($key === 'python') {
            $localVenvs = [
                base_path('scripts/.venv/bin/python'),
                base_path('scripts/.venv/Scripts/python.exe'),
            ];
            foreach ($localVenvs as $venvPy) {
                if (file_exists($venvPy)) {
                    return $venvPy;
                }
            }
        }

        $candidates = match ($key) {
            'gs' => array_merge(
                ['gs', 'gswin64c', 'gswin32c'],
                PHP_OS_FAMILY === 'Windows' ? (glob('C:/Program Files/gs/gs*/bin/gswin64c.exe') ?: []) : []
            ),
            'soffice' => [
                'soffice',
                'libreoffice',
                'C:\\Program Files\\LibreOffice\\program\\soffice.exe',
                'C:\\Program Files (x86)\\LibreOffice\\program\\soffice.exe',
            ],
            'qpdf' => array_merge(
                ['qpdf', 'C:\\Program Files\\qpdf\\bin\\qpdf.exe'],
                PHP_OS_FAMILY === 'Windows' ? (glob('C:/Program Files/qpdf*/bin/qpdf.exe') ?: []) : []
            ),
            'tesseract' => ['tesseract', 'C:\\Program Files\\Tesseract-OCR\\tesseract.exe'],
            'python' => PHP_OS_FAMILY === 'Windows' ? ['python', 'py', 'python3'] : ['python3', 'python'],
            default => [$key],
        };

        $whichCmd = PHP_OS_FAMILY === 'Windows' ? 'where' : 'which';

        foreach ($candidates as $cand) {
            if ((str_contains($cand, '/') || str_contains($cand, '\\')) && file_exists($cand)) {
                return $cand;
            }
            $probe = Process::timeout(4)->run([$whichCmd, $cand]);
            if ($probe->successful()) {
                $lines = array_filter(array_map('trim', explode("\n", trim($probe->output()))));
                foreach ($lines as $line) {
                    // Skip Windows Microsoft Store dummy App Execution Aliases
                    if ($key === 'python' && stripos($line, 'WindowsApps') !== false) {
                        continue;
                    }
                    return $line;
                }
            }
        }

        return null;
    }

    private function probePythonCapabilities(string $python): array
    {
        $probe = Process::timeout(8)->run([
            $python,
            '-c',
            'import json, importlib.util as u; has_mupdf = bool(u.find_spec("pymupdf")); print(json.dumps({"pdf2docx": bool(u.find_spec("pdf2docx")), "pptx": bool(u.find_spec("pptx")), "excel": bool(u.find_spec("openpyxl")) and has_mupdf, "markdown": bool(u.find_spec("pymupdf4llm")), "ocr": bool(u.find_spec("ocrmypdf")), "pymupdf": has_mupdf}))',
        ]);

        if (! $probe->successful()) {
            return ['pdf2docx' => false, 'pptx' => false, 'excel' => false, 'markdown' => false, 'ocr' => false, 'pymupdf' => false];
        }

        return json_decode(trim($probe->output()), true) ?: [
            'pdf2docx' => false, 'pptx' => false, 'excel' => false, 'markdown' => false, 'ocr' => false, 'pymupdf' => false,
        ];
    }
}
