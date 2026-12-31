<?php

declare(strict_types=1);

use App\Mcp\Middleware\EnsureMcpEnabled;
use App\Mcp\Servers\SendocsServer;
use Illuminate\Support\Facades\Route;
use Laravel\Mcp\Facades\Mcp;
use Laravel\Mcp\Server\Registrar;
use Laravel\Passport\Http\Middleware\CheckToken;

Route::middleware(EnsureMcpEnabled::class)->group(function (): void {
    Mcp::web('/mcp', SendocsServer::class)
        ->middleware(['auth:mcp', CheckToken::using(Registrar::OAUTH_SCOPE), 'throttle:mcp'])
        ->name('mcp');
});
