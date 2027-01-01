<?php

declare(strict_types=1);

namespace App\Mcp\Controllers;

use App\Mcp\Services\ConnectedApps;
use App\Mcp\Services\FilePermissions;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Http\Response;
use Laravel\Passport\Token;

/**
 * List and disconnect the owner's AI apps, and the files they may read. This works while MCP is turned off
 * too, so access can always be removed.
 */
final readonly class ConnectedAppController
{
    /**
     * Create a new class instance.
     */
    public function __construct(
        private ConnectedApps $apps,
        private FilePermissions $permissions,
    ) {}

    /**
     * List the connected apps, most recently active first, with the files each
     * may read.
     */
    public function index(Request $request): JsonResponse
    {
        $files = $this->permissions->files($request->user());

        return response()->json([
            'data' => $this->apps->for($request->user())->map(fn (Token $token): array => [
                'id'           => $token->getAttribute('client_id'),
                'name'         => $token->client->name,
                'lastActiveAt' => $token->created_at?->toIso8601String(),
                'files'        => $files->get($token->getAttribute('client_id'), []),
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

    /**
     * Stop one app from reading one file. It has to ask again.
     */
    public function destroyFile(Request $request, string $appId, string $documentId): Response
    {
        $this->permissions->remove($request->user(), $appId, $documentId);

        return response()->noContent();
    }
}
