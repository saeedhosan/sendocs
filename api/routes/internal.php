<?php

declare(strict_types=1);

use App\Assistant\Controllers\DocumentToolController;
use App\Assistant\Middleware\EnsureToolCallAllowed;
use Illuminate\Support\Facades\Route;

// Called only by the AI service. The web proxy does not forward /internal, but
// an API on its own public domain exposes it, so the middleware must refuse
// every other caller.
Route::prefix('v1/tools')->middleware(EnsureToolCallAllowed::class)->group(function (): void {
    Route::post('documents.list', [DocumentToolController::class, 'index'])->name('internal.tools.documents.list');
    Route::post('documents.get', [DocumentToolController::class, 'show'])->name('internal.tools.documents.get');
});
