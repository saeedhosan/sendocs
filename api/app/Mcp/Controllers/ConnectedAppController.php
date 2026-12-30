<?php

declare(strict_types=1);

namespace App\Mcp\Controllers;

use App\Mcp\Services\ConnectedApps;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Http\Response;
use Laravel\Passport\Token;

/**
 * List and disconnect the owner's AI apps. This works while MCP is turned off
 * too, so access can always be removed.
 */
final readonly class ConnectedAppController
{
    /**
     * Create a new class instance.
     */
    public function __construct(private ConnectedApps $apps) {}

    /**
     * List the connected apps, most recently active first.
     */
    public function index(Request $request): JsonResponse
    {
        return response()->json([
            'data' => $this->apps->for($request->user())->map(fn (Token $token): array => [
                'id'           => $token->getAttribute('client_id'),
                'name'         => $token->client->name,
                'lastActiveAt' => $token->created_at?->toIso8601String(),
            ]),
        ]);
    }

    /**
     * Disconnect one app.
     */
    public function destroy(Request $request, string $appId): Response
    {
        $this->apps->disconnect($request->user(), $appId);

        return response()->noContent();
    }
}
