<?php

declare(strict_types=1);

namespace App\Assistant\Controllers;

use App\Assistant\Actions\GetAssistantDocument;
use App\Assistant\Actions\ListAssistantDocuments;
use App\Assistant\Services\ToolContext;
use App\Exceptions\ApiException;
use App\Models\Document;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Str;

/**
 * The read-only document tools of the AI service. Whose documents they read
 * comes from the tool context, never from the arguments.
 */
final class DocumentToolController
{
    /** Above every plan's items per request, so a list is only ever cut as a safeguard. */
    private const int MAX_DOCUMENTS = 50;

    /** Labels and file names are written by people, so their length is bounded too. */
    private const int MAX_TEXT = 255;

    /** `documents.list` */
    public function index(Request $request, ListAssistantDocuments $documents): JsonResponse
    {
        $this->arguments($request, []);

        $context = $this->context($request);
        $found   = $documents->handle($context->owner, $context->requestId);

        return response()->json([
            'documents' => $found->take(self::MAX_DOCUMENTS)->map($this->summary(...))->all(),
            'truncated' => $found->count() > self::MAX_DOCUMENTS,
        ]);
    }

    /** `documents.get` */
    public function show(Request $request, GetAssistantDocument $documents): JsonResponse
    {
        $arguments = $this->arguments($request, ['documentId' => ['required', 'string', 'uuid']]);
        $context   = $this->context($request);
        $document  = $documents->handle(
            $context->owner,
            $context->requestId,
            Str::lower((string) $arguments['documentId']),
        );

        return response()->json([
            'document' => [
                ...$this->summary($document),
                'mimeType'   => $document->mime_type,
                'sizeBytes'  => $document->size_bytes,
                'uploadedAt' => $document->uploaded_at->toIso8601String(),
            ],
        ]);
    }

    /**
     * Validate the arguments and refuse any the tool does not define, such as
     * an owner or request id.
     *
     * @param  array<string, list<string>>  $rules
     * @return array<string, mixed>
     */
    private function arguments(Request $request, array $rules): array
    {
        $unknown = array_diff(array_keys($request->all()), array_keys($rules));

        if ($unknown !== []) {
            throw ApiException::validationFailed(
                array_fill_keys($unknown, ['This argument is not supported.']),
            );
        }

        return $request->validate($rules);
    }

    private function context(Request $request): ToolContext
    {
        $context = $request->attributes->get('tool_context');

        return $context instanceof ToolContext ? $context : throw ApiException::unauthenticated();
    }

    /**
     * @return array{id: string, label: string, fileName: string, status: string|null}
     */
    private function summary(Document $document): array
    {
        return [
            'id'       => (string) $document->getKey(),
            'label'    => Str::limit((string) $document->requestItem?->label, self::MAX_TEXT, ''),
            'fileName' => Str::limit($document->original_name, self::MAX_TEXT, ''),
            'status'   => $document->ingestion?->status,
        ];
    }
}
