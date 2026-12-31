<?php

declare(strict_types=1);

namespace App\Mcp\Middleware;

use App\Mcp\Tools\AccountTool;
use App\Mcp\Tools\GetFileTool;
use App\Mcp\Tools\WriteTool;
use Closure;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Laravel\Mcp\Server\Registrar;
use Symfony\Component\HttpFoundation\Response;

/**
 * Tell apps about the write, files, and account scopes. Laravel MCP names only its own scope in the
 * OAuth metadata and the registration answer.
 */
final class OfferScopes
{
    /**
     * Handle an incoming request.
     */
    public function handle(Request $request, Closure $next): Response
    {
        $response = $next($request);

        if ($response instanceof JsonResponse && $response->isSuccessful()) {
            $scopes = [Registrar::OAUTH_SCOPE, WriteTool::SCOPE, GetFileTool::SCOPE, AccountTool::SCOPE];

            $response->setData([
                ...$response->getData(true),
                ...$request->isMethod('POST') ? ['scope' => implode(' ', $scopes)] : ['scopes_supported' => $scopes],
            ]);
        }

        return $response;
    }
}
