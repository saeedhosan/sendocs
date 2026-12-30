<?php

declare(strict_types=1);

namespace App\Assistant\Actions;

use App\DocumentRequests\Actions\ShowRequest;
use App\Exceptions\ApiException;
use App\Models\Document;
use App\Models\User;
use Illuminate\Support\Collection;

/**
 * The documents of one request that its owner enabled for Ask AI, in item
 * order. Documents without that opt-in are never shown to the AI.
 */
final readonly class ListAssistantDocuments
{
    public function __construct(private ShowRequest $showRequest) {}

    /**
     * @return Collection<int, Document>
     *
     * @throws ApiException
     */
    public function handle(User $owner, string $requestId): Collection
    {
        $documents = collect();

        foreach ($this->showRequest->handle($owner, $requestId)->items as $item) {
            if ($item->document?->ingestion !== null) {
                $documents->push($item->document->setRelation('requestItem', $item));
            }
        }

        return $documents;
    }
}
