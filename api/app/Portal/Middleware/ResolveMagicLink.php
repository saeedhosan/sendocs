<?php

declare(strict_types=1);

namespace App\Portal\Middleware;

use App\Models\DocumentRequest;
use App\Portal\Services\MagicLinkGuard;
use Closure;
use Illuminate\Http\Request;
use Symfony\Component\HttpFoundation\Response;

final readonly class ResolveMagicLink
{
    public function __construct(
        private MagicLinkGuard $guard,
    ) {}

    public function handle(Request $request, Closure $next): Response
    {
        $token = (string) $request->route('token');

        $portalRequest = $this->guard->resolve($token);
        $this->recordFirstOpen($portalRequest);

        $request->attributes->set('portal.request', $portalRequest);

        return $next($request);
    }

    /**
     * From the first open on, the owner is warned before a rename. A rename may
     * be saving right now, so read the request again after this write, which
     * waits for it.
     */
    private function recordFirstOpen(DocumentRequest $portalRequest): void
    {
        if ($portalRequest->first_opened_at !== null) {
            return;
        }

        DocumentRequest::query()
            ->whereKey($portalRequest->getKey())
            ->whereNull('first_opened_at')
            ->update(['first_opened_at' => now()]);

        $portalRequest->refresh();
    }
}
