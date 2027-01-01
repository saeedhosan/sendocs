<?php

declare(strict_types=1);

use App\Account\Controllers\AccountController;
use App\Account\Controllers\AccountUsageController;
use App\Assistant\Controllers\ConversationController;
use App\Assistant\Controllers\DocumentAssistantController;
use App\Assistant\Controllers\QuestionController;
use App\Assistant\Middleware\EnsureQuestionAllowed;
use App\Auth\Middleware\VerifyCsrfToken;
use App\Billing\Controllers\CheckoutController;
use App\Billing\Controllers\CustomerPortalController;
use App\DocumentRequests\Controllers\DocumentRequestController;
use App\Mcp\Controllers\ConnectedAppController;
use Illuminate\Support\Facades\Route;

Route::patch('account', [AccountController::class, 'update'])
    ->middleware([VerifyCsrfToken::class, 'throttle:account.update'])
    ->name('account.update');

Route::get('account/usage', AccountUsageController::class)
    ->middleware('throttle:account.usage')
    ->name('account.usage');

Route::get('account/connected-apps', [ConnectedAppController::class, 'index'])
    ->middleware('throttle:mcp.manage')
    ->name('account.connected-apps.index');

Route::delete('account/connected-apps/{appId}', [ConnectedAppController::class, 'destroy'])
    ->whereUuid('appId')
    ->middleware([VerifyCsrfToken::class, 'throttle:mcp.manage'])
    ->name('account.connected-apps.destroy');

Route::delete('account/connected-apps/{appId}/files/{documentId}', [ConnectedAppController::class, 'destroyFile'])
    ->whereUuid(['appId', 'documentId'])
    ->middleware([VerifyCsrfToken::class, 'throttle:mcp.manage'])
    ->name('account.connected-apps.files.destroy');

Route::post('billing/checkout', CheckoutController::class)
    ->middleware([VerifyCsrfToken::class, 'throttle:billing.checkout'])
    ->name('billing.checkout');

Route::post('billing/portal', CustomerPortalController::class)
    ->middleware([VerifyCsrfToken::class, 'throttle:billing.portal'])
    ->name('billing.portal');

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

Route::post('requests/{requestId}/items/{itemId}/assistant', [DocumentAssistantController::class, 'enable'])
    ->middleware([VerifyCsrfToken::class, 'throttle:document-requests.write'])
    ->name('requests.items.assistant.enable');

Route::get('requests/{requestId}/items/{itemId}/conversation', [ConversationController::class, 'show'])
    ->middleware('throttle:document-requests.read')
    ->name('requests.items.conversation.show');

Route::delete('requests/{requestId}/items/{itemId}/conversation', [ConversationController::class, 'destroy'])
    ->middleware([VerifyCsrfToken::class, 'throttle:document-requests.write'])
    ->name('requests.items.conversation.destroy');

Route::post('requests/{requestId}/questions', [QuestionController::class, 'store'])
    ->middleware([VerifyCsrfToken::class, 'throttle:assistant.questions', EnsureQuestionAllowed::class])
    ->name('requests.questions.store');

Route::delete('requests/{requestId}', [DocumentRequestController::class, 'destroy'])
    ->middleware([VerifyCsrfToken::class, 'throttle:document-requests.write'])
    ->name('requests.destroy');

Route::delete('requests/{requestId}/items/{itemId}/document', [DocumentRequestController::class, 'destroyDocument'])
    ->middleware([VerifyCsrfToken::class, 'throttle:document-requests.write'])
    ->name('requests.items.document.destroy');
