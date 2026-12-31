<?php

declare(strict_types=1);

namespace App\DocumentRequests\Actions;

use App\Exceptions\ApiException;
use App\Models\DocumentRequest;
use App\Models\RequestItem;
use App\Models\User;
use Illuminate\Support\Facades\DB;

final readonly class UpdateRequest
{
    public function __construct(private ShowRequest $show) {}

    /**
     * Rename a request, its items, or both, until the client uploads the first
     * file. Either every change is saved or none is.
     *
     * @param  array{title?: string, items?: list<array{id: string, label: string}>}  $attributes
     */
    public function handle(User $owner, string $requestId, array $attributes): DocumentRequest
    {
        return DB::transaction(function () use ($owner, $requestId, $attributes): DocumentRequest {
            // Uploads take the same lock, so a file cannot arrive between the
            // check below and the new names.
            User::query()->whereKey($owner->getKey())->lockForUpdate()->firstOrFail();

            $request = $this->show->handle($owner, $requestId);

            if ($request->items->contains(fn (RequestItem $item): bool => $item->document !== null)) {
                throw new ApiException(
                    'request_already_started',
                    'The client has already uploaded a file, so this request can no longer be changed.',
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
