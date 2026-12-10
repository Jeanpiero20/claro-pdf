<?php

use App\Http\Controllers\PdfToolController;
use Illuminate\Support\Facades\Route;

Route::middleware('throttle:120,1')->group(function () {
    Route::get('/health', [PdfToolController::class, 'health']);
    Route::get('/sample-docx', [PdfToolController::class, 'sampleDocx']);
    Route::get('/sample-xlsx', [PdfToolController::class, 'sampleXlsx']);
    Route::get('/sample-pptx', [PdfToolController::class, 'samplePptx']);
    Route::get('/sample-scanned-pdf', [PdfToolController::class, 'sampleScannedPdf']);
});

Route::middleware('throttle:30,1')->group(function () {
    Route::post('/compress', [PdfToolController::class, 'compress']);
    Route::post('/office-to-pdf', [PdfToolController::class, 'officeToPdf']);
    Route::post('/html-to-pdf', [PdfToolController::class, 'htmlToPdf']);
    Route::post('/protect', [PdfToolController::class, 'protect']);
    Route::post('/unlock', [PdfToolController::class, 'unlock']);
    Route::post('/pdf-to-pdfa', [PdfToolController::class, 'pdfToPdfa']);
    Route::post('/repair', [PdfToolController::class, 'repair']);
    Route::post('/grayscale', [PdfToolController::class, 'grayscale']);
    Route::post('/ocr', [PdfToolController::class, 'ocr']);

    Route::post('/pdf-to-word', [PdfToolController::class, 'pdfToWord']);
    Route::post('/pdf-to-ppt', [PdfToolController::class, 'pdfToPpt']);
    Route::post('/pdf-to-excel', [PdfToolController::class, 'pdfToExcel']);
    Route::post('/pdf-to-markdown', [PdfToolController::class, 'pdfToMarkdown']);
    Route::post('/extract-images', [PdfToolController::class, 'extractImages']);
    Route::post('/edit-pdf', [PdfToolController::class, 'editPdf']);
});
