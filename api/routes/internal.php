<?php

declare(strict_types=1);

use App\Assistant\Controllers\DocumentToolController;
use App\Assistant\Middleware\EnsureToolCallAllowed;
use Illuminate\Support\Facades\Route;

// Called only by the AI service. The web proxy forwards /api and /health, so
// nothing under /internal is reachable through the public origin.
Route::prefix('v1/tools')->middleware(EnsureToolCallAllowed::class)->group(function (): void {
    Route::post('documents.list', [DocumentToolController::class, 'index'])->name('internal.tools.documents.list');
    Route::post('documents.get', [DocumentToolController::class, 'show'])->name('internal.tools.documents.get');
});
