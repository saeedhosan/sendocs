<?php

declare(strict_types=1);

use App\Billing\Controllers\StripeWebhookController;
use Illuminate\Support\Facades\Route;

Route::prefix('v1')->group(function (): void {
    Route::prefix('auth')->group(base_path('routes/v1/auth.php'));
    Route::group([], base_path('routes/v1/portal.php'));
    Route::group([], base_path('routes/v1/contact.php'));
    Route::middleware('auth:owner')->group(base_path('routes/v1/owner.php'));
    Route::middleware('auth:owner')->group(base_path('routes/v1/mcp.php'));

    // Called by Stripe, not the browser: no session or CSRF, signature only.
    Route::post('billing/webhooks/stripe', [StripeWebhookController::class, 'handleWebhook'])
        ->middleware('throttle:billing.webhooks')
        ->name('billing.webhooks.stripe');
});

Route::get('/ping', fn (): string => 'pong1');
