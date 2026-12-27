<?php

declare(strict_types=1);

namespace App\Assistant\Controllers;

use App\Assistant\Services\QuestionService;
use App\Exceptions\ApiException;
use App\Models\DocumentRequest;
use App\Models\User;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Validator;
use Illuminate\Support\Str;
use Symfony\Component\HttpFoundation\StreamedResponse;

final class QuestionController
{
    public function store(Request $request, string $requestId, QuestionService $questions): StreamedResponse
    {
        $validated = $request->validate([
            'question' => ['required', 'string', 'max:500'],
            'itemId'   => ['sometimes', 'uuid'],
        ]);

        $idempotencyKey = $request->header('Idempotency-Key');

        Validator::make(
            ['idempotencyKey' => $idempotencyKey],
            ['idempotencyKey' => ['nullable', 'uuid']],
        )->validate();

        $owner           = $request->user();
        $documentRequest = $request->attributes->get('assistant_request');

        if (($owner instanceof User) === false) {
            throw ApiException::unauthenticated();
        }

        if (($documentRequest instanceof DocumentRequest) === false || (string) $documentRequest->getKey() !== $requestId) {
            throw new ApiException('not_found', 'Not found.', 404);
        }

        return $questions->stream(
            $owner,
            $documentRequest,
            (string) $validated['question'],
            isset($validated['itemId']) ? (string) $validated['itemId'] : null,
            $idempotencyKey === null ? null : Str::lower($idempotencyKey),
        );
    }
}
