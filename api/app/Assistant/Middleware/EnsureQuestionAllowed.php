<?php

declare(strict_types=1);

namespace App\Assistant\Middleware;

use App\Assistant\Services\QuestionGuard;
use App\Exceptions\ApiException;
use App\Models\User;
use Closure;
use Illuminate\Http\Request;
use Symfony\Component\HttpFoundation\Response;

/**
 * Run the AI question eligibility checks before the controller can call AI.
 *
 * The route must also use auth:owner, VerifyCsrfToken, and
 * throttle:assistant.questions.
 */
final class EnsureQuestionAllowed
{
    private readonly QuestionGuard $guard;

    public function __construct(QuestionGuard $guard)
    {
        $this->guard = $guard;
    }

    /**
     * @param  Closure(Request): Response  $next
     */
    public function handle(Request $request, Closure $next): Response
    {
        $owner = $request->user();
        $requestId = $request->route('requestId');

        if ($owner instanceof User && is_string($requestId) && $requestId !== '') {
            $documentRequest = $this->guard->authorize($owner, $requestId);

            $request->attributes->set('assistant_request', $documentRequest);

            return $next($request);
        }

        throw ApiException::unauthenticated();
    }
}
