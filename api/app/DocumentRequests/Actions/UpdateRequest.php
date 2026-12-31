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
     * Rename a request, its items that have no file yet, or both. Once the
     * client link was opened, the owner must ask for the change explicitly.
     * Either every change is saved or none is.
     *
     * @param  array{title?: string, items?: list<array{id: string, label: string}>}  $attributes
     */
    public function handle(User $owner, string $requestId, array $attributes, bool $evenIfOpened = false): DocumentRequest
    {
        return DB::transaction(function () use ($owner, $requestId, $attributes, $evenIfOpened): DocumentRequest {
            // An upload locks the owner and a first open writes to the request,
            // so neither can happen between the checks below and the new names.
            User::query()->whereKey($owner->getKey())->lockForUpdate()->firstOrFail();

            $request = DocumentRequest::query()
                ->whereKey($requestId)
                ->where('owner_id', $owner->getKey())
                ->with('items.document.ingestion')
                ->lockForUpdate()
                ->first();

            if ($request === null) {
                throw new ApiException('not_found', 'Not found.', 404);
            }

            if ($request->first_opened_at !== null && ! $evenIfOpened) {
                throw new ApiException(
                    'request_already_opened',
                    'The client link has already been opened. Changing names now can confuse the client, so it is not recommended.',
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

                if ($item->document !== null) {
                    throw new ApiException(
                        'item_already_uploaded',
                        "\"{$item->label}\" already has a file, so it cannot be renamed.",
                        409,
                    );
                }

                $item->update(['label' => $change['label']]);
            }

            return $request;
        });
    }
}
