<?php

declare(strict_types=1);

use App\Mcp\Controllers\OAuthAuthorizationController;
use App\Mcp\Middleware\EnsureMcpEnabled;
use App\Mcp\Middleware\OfferWriteScope;
use App\Mcp\Servers\SendocsServer;
use Illuminate\Support\Facades\Route;
use Laravel\Mcp\Facades\Mcp;
use Laravel\Mcp\Server\Http\Controllers\OAuthRegisterController;
use Laravel\Mcp\Server\Registrar;
use Laravel\Passport\Http\Controllers\AccessTokenController;
use Laravel\Passport\Http\Middleware\CheckToken;

Route::middleware(EnsureMcpEnabled::class)->group(function (): void {
    Mcp::web('/mcp', SendocsServer::class)
        ->middleware(['auth:mcp', CheckToken::using(Registrar::OAUTH_SCOPE), 'throttle:mcp'])
        ->name('mcp');

    // The OAuth endpoints and names Laravel MCP advertises in its metadata.
    Route::middleware(OfferWriteScope::class)->group(function (): void {
        Mcp::oauthRoutes(registration: false);

        Route::post('/oauth/register', OAuthRegisterController::class)
            ->middleware('throttle:mcp.register')
            ->name('mcp.oauth.register');
    });

    Route::get('/oauth/authorize', [OAuthAuthorizationController::class, 'redirect'])
        ->name('passport.authorizations.authorize');

    Route::post('/oauth/token', [AccessTokenController::class, 'issueToken'])
        ->middleware('throttle:mcp.token')
        ->name('passport.token');
});
