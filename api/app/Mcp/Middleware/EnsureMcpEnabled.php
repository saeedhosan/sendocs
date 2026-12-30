<?php

declare(strict_types=1);

namespace App\Mcp\Middleware;

use Closure;
use Illuminate\Http\Request;
use Symfony\Component\HttpFoundation\Response;

/**
 * Hide every MCP route while MCP_ENABLED is off.
 */
final class EnsureMcpEnabled
{
    /**
     * Handle an incoming request.
     */
    public function handle(Request $request, Closure $next): Response
    {
        abort_unless((bool) config('mcp.enabled'), 404);

        return $next($request);
    }
}
