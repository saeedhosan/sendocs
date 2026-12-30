<?php

declare(strict_types=1);

namespace App\Assistant\Actions;

use App\Exceptions\ApiException;
use App\Models\Document;
use App\Models\User;

/**
 * One document of a request that its owner enabled for Ask AI. Any other
 * document is not found, whoever owns it.
 */
final readonly class GetAssistantDocument
{
    public function __construct(private ListAssistantDocuments $documents) {}

    /**
     * @throws ApiException
     */
    public function handle(User $owner, string $requestId, string $documentId): Document
    {
        return $this->documents->handle($owner, $requestId)->firstWhere('id', $documentId)
            ?? throw new ApiException('not_found', 'Not found.', 404);
    }
}
