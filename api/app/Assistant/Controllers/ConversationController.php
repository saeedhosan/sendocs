<?php

declare(strict_types=1);

namespace App\Assistant\Controllers;

use App\Assistant\Resources\AssistantMessageResource;
use App\Assistant\Services\ConversationService;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Http\Response;

final class ConversationController
{
    public function show(string $requestId, string $itemId, ConversationService $conversations, Request $request): JsonResponse
    {
        $validated = $request->validate(['cursor' => ['sometimes', 'uuid']]);

        $page = $conversations->page(
            $conversations->document($request->user(), $requestId, $itemId),
            isset($validated['cursor']) ? (string) $validated['cursor'] : null,
        );

        return response()->json([
            'data'       => AssistantMessageResource::collection($page['messages'])->resolve($request),
            'nextCursor' => $page['nextCursor'],
        ]);
    }

    public function destroy(string $requestId, string $itemId, ConversationService $conversations, Request $request): Response
    {
        $conversations->clear($conversations->document($request->user(), $requestId, $itemId));

        return response()->noContent();
    }
}
