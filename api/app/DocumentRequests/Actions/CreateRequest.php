<?php

declare(strict_types=1);

namespace App\DocumentRequests\Actions;

use App\DocumentRequests\Services\MagicLinkService;
use App\Exceptions\ApiException;
use App\Models\DocumentRequest;
use App\Models\User;
use Illuminate\Support\Facades\DB;

final readonly class CreateRequest
{
    private const int ACTIVE_REQUEST_LIMIT = 5;

    public function __construct(
        private MagicLinkService $links,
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

            if ($lockedOwner->isFreePlan()) {
                $activeRequests = DocumentRequest::query()
                    ->where('owner_id', $lockedOwner->getKey())
                    ->whereNull('revoked_at')
                    ->where('expires_at', '>', now())
                    ->count();

                if ($activeRequests >= self::ACTIVE_REQUEST_LIMIT) {
                    throw new ApiException(
                        'active_request_limit_reached',
                        'You have reached the 5 active request limit.',
                        409,
                    );
                }

                if ($lockedOwner->remaining_request_quota <= 0) {
                    throw new ApiException(
                        'request_creation_quota_exhausted',
                        'You have used all 10 Free request creations.',
                        409,
                    );
                }
            }

            $request = new DocumentRequest([
                'owner_id'   => $lockedOwner->getKey(),
                'title'      => $attributes['title'],
                'token_hash' => $this->links->hash($token),
                'expires_at' => $this->links->expiry(),
            ]);
            $request->save();

            foreach (array_values($attributes['items']) as $position => $item) {
                $request->items()->create([
                    'label'    => $item['label'],
                    'position' => $position + 1,
                ]);
            }

            if ($lockedOwner->isFreePlan()) {
                $lockedOwner->decrement('remaining_request_quota');
            }

            return $request->load('items');
        });

        return ['request' => $request, 'token' => $token];
    }
}
