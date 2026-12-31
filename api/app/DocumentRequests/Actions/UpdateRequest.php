<?php

declare(strict_types=1);

namespace App\DocumentRequests\Actions;

use App\Exceptions\ApiException;
use App\Models\DocumentRequest;
use App\Models\User;
use Illuminate\Support\Facades\DB;

final readonly class UpdateRequest
{
    /**
     * Rename a request, its items, or both, until the client link is first
     * opened. Either every change is saved or none is.
     *
     * @param  array{title?: string, items?: list<array{id: string, label: string}>}  $attributes
     */
    public function handle(User $owner, string $requestId, array $attributes): DocumentRequest
    {
        return DB::transaction(function () use ($owner, $requestId, $attributes): DocumentRequest {
            // Opening the link writes to this row, so the client cannot open it
            // between the check below and the new names.
            $request = DocumentRequest::query()
                ->whereKey($requestId)
                ->where('owner_id', $owner->getKey())
                ->with('items.document.ingestion')
                ->lockForUpdate()
                ->first();

            if ($request === null) {
                throw new ApiException('not_found', 'Not found.', 404);
            }

            if ($request->first_opened_at !== null) {
                throw new ApiException(
                    'request_already_opened',
                    'The client link has already been opened, so this request can no longer be changed.',
                    409,
                );
            }

            if (isset($attributes['title'])) {
                $request->update(['title' => $attributes['title']]);
            }

            foreach ($attributes['items'] ?? [] as $change) {
                $item = $request->items->find($change['id']);

                if ($item === null) {
                    throw new ApiException('not_found', 'Not found.', 404);
                }

                $item->update(['label' => $change['label']]);
            }

            return $request;
        });
    }
}
