<?php

declare(strict_types=1);

namespace App\DocumentRequests\Actions;

use App\Assistant\Services\AiDeletionOutbox;
use App\Exceptions\ApiException;
use App\Models\DocumentRequest;
use App\Models\RequestItem;
use App\Storage\StorageDeletionOutbox;
use Illuminate\Support\Facades\DB;

final readonly class DeleteDocument
{
    public function __construct(
        private StorageDeletionOutbox $storageDeletionOutbox,
        private AiDeletionOutbox $aiDeletionOutbox,
    ) {}

    public function execute(DocumentRequest $request, string $itemId): void
    {
        $request->loadMissing('items.document');

        /** @var RequestItem|null $item */
        $item = $request->items->first(
            static fn (RequestItem $item): bool => $item->getKey() === $itemId,
        );

        if ($item === null || $item->document === null) {
            throw new ApiException('not_found', 'Not found.', 404);
        }

        $document = $item->document;

        DB::transaction(function () use ($item, $document, $request): void {
            $this->storageDeletionOutbox->enqueue([[
                'storage_key' => $document->storage_key,
                'owner_id'    => (string) $request->owner_id,
                'size_bytes'  => $document->size_bytes,
            ]]);

            $this->aiDeletionOutbox->enqueue('document', (string) $document->getKey());

            // Only this file: the client may have uploaded another one meanwhile.
            if ($item->document()->whereKey($document->getKey())->delete() !== 1) {
                throw new ApiException('not_found', 'Not found.', 404);
            }
        });
    }
}
