<?php

declare(strict_types=1);

use App\Account\Controllers\AccountController;
use App\Account\Controllers\AccountUsageController;
use App\Auth\Middleware\VerifyCsrfToken;
use App\Billing\Controllers\CheckoutController;
use App\Billing\Controllers\SubscriptionController;
use App\DocumentRequests\Controllers\DocumentRequestController;
use Illuminate\Support\Facades\Route;

Route::patch('account', [AccountController::class, 'update'])
    ->middleware([VerifyCsrfToken::class, 'throttle:account.update'])
    ->name('account.update');

Route::get('account/usage', AccountUsageController::class)
    ->middleware('throttle:account.usage')
    ->name('account.usage');

Route::post('billing/checkout', CheckoutController::class)
    ->middleware([VerifyCsrfToken::class, 'throttle:billing.checkout'])
    ->name('billing.checkout');

Route::post('billing/subscription/plan', [SubscriptionController::class, 'changePlan'])
    ->middleware([VerifyCsrfToken::class, 'throttle:billing.subscription'])
    ->name('billing.subscription.plan');

Route::post('billing/subscription/cancel', [SubscriptionController::class, 'cancel'])
    ->middleware([VerifyCsrfToken::class, 'throttle:billing.subscription'])
    ->name('billing.subscription.cancel');

Route::post('billing/subscription/resume', [SubscriptionController::class, 'resume'])
    ->middleware([VerifyCsrfToken::class, 'throttle:billing.subscription'])
    ->name('billing.subscription.resume');

Route::get('requests', [DocumentRequestController::class, 'index'])
    ->middleware('throttle:document-requests.read')
    ->name('requests.index');

Route::post('requests', [DocumentRequestController::class, 'store'])
    ->middleware([VerifyCsrfToken::class, 'throttle:document-requests.write'])
    ->name('requests.store');

Route::post('requests/{requestId}/revoke', [DocumentRequestController::class, 'revoke'])
    ->middleware([VerifyCsrfToken::class, 'throttle:document-requests.write'])
    ->name('requests.revoke');

Route::get('requests/{requestId}', [DocumentRequestController::class, 'show'])
    ->middleware('throttle:document-requests.read')
    ->name('requests.show');

Route::delete('requests/{requestId}', [DocumentRequestController::class, 'destroy'])
    ->middleware([VerifyCsrfToken::class, 'throttle:document-requests.write'])
    ->name('requests.destroy');

Route::delete('requests/{requestId}/items/{itemId}/document', [DocumentRequestController::class, 'destroyDocument'])
    ->middleware([VerifyCsrfToken::class, 'throttle:document-requests.write'])
    ->name('requests.items.document.destroy');
