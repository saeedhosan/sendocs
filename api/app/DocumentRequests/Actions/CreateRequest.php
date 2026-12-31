<?php

declare(strict_types=1);

namespace App\DocumentRequests\Actions;

use App\Billing\Services\RequestQuota;
use App\DocumentRequests\Services\MagicLinkService;
use App\Models\DocumentRequest;
use App\Models\User;
use Illuminate\Support\Facades\DB;

final readonly class CreateRequest
{
    public function __construct(
        private MagicLinkService $links,
        private RequestQuota $quota,
    ) {}

    /** @return array{request: DocumentRequest, token: string} */
    public function handle(User $owner, array $attributes): array
    {
        $token = $this->links->generate();

        $request = DB::transaction(function () use ($owner, $attributes, $token): DocumentRequest {
            $lockedOwner = User::query()
                ->whereKey($owner->getKey())
                ->lockForUpdate()
                ->firstOrFail();

            $this->quota->ensureAvailable($lockedOwner);

            $request = new DocumentRequest([
                'owner_id'   => $lockedOwner->getKey(),
                'title'      => $attributes['title'],
                'token_hash' => $this->links->hash($token),
                'expires_at' => $this->links->expiry((int) ($attributes['expiresInDays'] ?? MagicLinkService::DEFAULT_DAYS)),
            ]);
            $request->save();

            foreach (array_values($attributes['items']) as $position => $item) {
                $request->items()->create([
                    'label'    => $item['label'],
                    'position' => $position + 1,
                ]);
            }

            $this->quota->consume($lockedOwner);

            return $request->load('items');
        });

        return ['request' => $request, 'token' => $token];
    }
}
