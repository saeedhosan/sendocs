<?php

declare(strict_types=1);

use App\Auth\Middleware\VerifyCsrfToken;
use App\Mcp\Controllers\OAuthAuthorizationController;
use App\Mcp\Middleware\EnsureMcpEnabled;
use Illuminate\Support\Facades\Route;

Route::prefix('mcp')->middleware([EnsureMcpEnabled::class, 'throttle:mcp.manage'])->group(function (): void {
    Route::get('authorization', [OAuthAuthorizationController::class, 'show'])
        ->name('mcp.authorization.show');

    Route::post('authorization', [OAuthAuthorizationController::class, 'store'])
        ->middleware(VerifyCsrfToken::class)
        ->name('mcp.authorization.store');
});
