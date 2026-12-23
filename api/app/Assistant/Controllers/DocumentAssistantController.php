<?php

declare(strict_types=1);

namespace App\Assistant\Controllers;

use App\Assistant\Actions\EnableDocumentAssistant;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;

final class DocumentAssistantController
{
    public function enable(
        string $requestId,
        string $itemId,
        EnableDocumentAssistant $enable,
        Request $request,
    ): JsonResponse {
        return response()->json(
            $enable->handle($request->user(), $requestId, $itemId),
        );
    }
}
