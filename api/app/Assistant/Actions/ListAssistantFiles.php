<?php

declare(strict_types=1);

namespace App\Assistant\Actions;

use App\DocumentRequests\Actions\ShowRequest;
use App\Exceptions\ApiException;
use App\Models\User;

/**
 * Details of one request's files for the AI: only files the owner enabled for
 * Ask AI, and no ids, storage keys, checksums, or links.
 */
final readonly class ListAssistantFiles
{
    /** The most the AI service accepts; above every plan's items per request. */
    private const int LIMIT = 50;

    public function __construct(private ShowRequest $showRequest) {}

    /**
     * `$itemId` marks the file the chat is about.
     *
     * @return list<array{label: string, fileName: string, type: string, sizeBytes: int, uploadedAt: string, status: string, selected: bool}>
     *
     * @throws ApiException
     */
    public function handle(User $owner, string $requestId, ?string $itemId = null): array
    {
        $files = [];

        foreach ($this->showRequest->handle($owner, $requestId)->items as $item) {
            $document  = $item->document;
            $ingestion = $document?->ingestion;

            if ($document === null || $ingestion === null) {
                continue;
            }

            $files[] = [
                'label'      => $item->label,
                'fileName'   => $document->original_name,
                'type'       => $document->mime_type,
                'sizeBytes'  => $document->size_bytes,
                'uploadedAt' => $document->uploaded_at->toIso8601String(),
                'status'     => $ingestion->status,
                'selected'   => $item->getKey() === $itemId,
            ];
        }

        return array_slice($files, 0, self::LIMIT);
    }
}
