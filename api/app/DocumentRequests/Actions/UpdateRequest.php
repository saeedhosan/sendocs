<?php

declare(strict_types=1);

namespace App\DocumentRequests\Actions;

use App\Exceptions\ApiException;
use App\Models\DocumentRequest;
use App\Models\User;
use Illuminate\Support\Facades\DB;

final readonly class UpdateRequest
{
    public function __construct(private ShowRequest $show) {}

    /**
     * Rename a request, its items that have no file yet, or both. Either every
     * change is saved or none is.
     *
     * @param  array{title?: string, items?: list<array{id: string, label: string}>}  $attributes
     */
    public function handle(User $owner, string $requestId, array $attributes): DocumentRequest
    {
        return DB::transaction(function () use ($owner, $requestId, $attributes): DocumentRequest {
            // Uploads take the same lock, so an item cannot receive its file
            // between the check below and the new name.
            User::query()->whereKey($owner->getKey())->lockForUpdate()->firstOrFail();

            $request = $this->show->handle($owner, $requestId);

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
