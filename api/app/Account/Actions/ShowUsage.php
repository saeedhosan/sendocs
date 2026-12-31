<?php

declare(strict_types=1);

namespace App\Account\Actions;

use App\Billing\Services\RequestQuota;
use App\Billing\Services\StorageUsage;
use App\Billing\SubscriptionStatus;
use App\Models\User;

final readonly class ShowUsage
{
    public function __construct(
        private RequestQuota $quota,
        private StorageUsage $storage,
    ) {}

    /**
     * The owner's plan, usage, limits, and subscription.
     *
     * @return array{plan: string, requests: array<string, mixed>, storage: array<string, int>, itemsPerRequestLimit: int, maxFileSizeBytes: int, subscription: array<string, mixed>}
     */
    public function handle(User $owner): array
    {
        $plan         = $owner->effectivePlan();
        $subscription = $owner->planSubscription();
        $status       = SubscriptionStatus::of($subscription);
        $canceling    = $status !== SubscriptionStatus::Free && $subscription?->onGracePeriod() === true;
        $requests     = $this->quota->usage($owner);

        return [
            'plan'     => $plan->value,
            'requests' => [
                'used'      => $requests['used'],
                'limit'     => $requests['limit'],
                'remaining' => $requests['remaining'],
                'resetsAt'  => $requests['resetsAt']?->toIso8601String(),
            ],
            'storage' => [
                'usedBytes'  => $this->storage->usedBytes($owner),
                'limitBytes' => $plan->storageLimitBytes(),
            ],
            'itemsPerRequestLimit' => $plan->itemsPerRequestLimit(),
            'maxFileSizeBytes'     => $plan->maxFileSizeBytes(),
            'subscription'         => [
                'plan'              => $plan->value,
                'status'            => $status->value,
                'cancelAtPeriodEnd' => $canceling,
                'currentPeriodEnd'  => match (true) {
                    $status === SubscriptionStatus::Free => null,
                    $canceling                           => $subscription->ends_at?->toIso8601String(),
                    default                              => $subscription?->current_period_end?->toIso8601String(),
                },
            ],
        ];
    }
}
