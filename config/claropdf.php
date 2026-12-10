<?php

return [
    'max_upload_mb' => (int) env('CLAROPDF_MAX_UPLOAD_MB', 50),

    /*
     * Optional explicit paths to native binaries (useful on Windows / Laragon / XAMPP).
     * Leave null to auto-detect from system PATH or standard Windows install folders.
     */
    'binaries' => [
        'gs' => env('CLAROPDF_GS_BIN'),
        'soffice' => env('CLAROPDF_SOFFICE_BIN'),
        'qpdf' => env('CLAROPDF_QPDF_BIN'),
        'tesseract' => env('CLAROPDF_TESSERACT_BIN'),
        'python' => env('CLAROPDF_PYTHON_BIN'),
    ],
];
