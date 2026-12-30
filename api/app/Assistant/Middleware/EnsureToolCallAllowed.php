<?php

declare(strict_types=1);

namespace App\Assistant\Middleware;

use App\Assistant\Services\ToolContext;
use App\Exceptions\ApiException;
use Closure;
use Illuminate\Http\Request;
use Symfony\Component\HttpFoundation\Response;

/**
 * Only the AI service may call a tool, only while the feature is on, and only
 * with a context the API issued. Anything missing or invalid is refused before
 * the tool runs.
 */
final class EnsureToolCallAllowed
{
    public const string CONTEXT_HEADER = 'X-Tool-Context';

    /**
     * @param  Closure(Request): Response  $next
     */
    public function handle(Request $request, Closure $next): Response
    {
        $expected = (string) config('services.ai.token');

        if ($expected === '' || ! hash_equals($expected, (string) $request->bearerToken())) {
            throw new ApiException('unauthenticated', 'A valid service token is required.', 401);
        }

        if (config('services.ai.document_tools') !== true) {
            throw new ApiException('tools_disabled', 'Document tools are turned off.', 403);
        }

        $request->attributes->set(
            'tool_context',
            ToolContext::resolve((string) $request->header(self::CONTEXT_HEADER)),
        );

        return $next($request);
    }
}
