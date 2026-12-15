<?php

declare(strict_types=1);

namespace App\Billing\Actions;

use App\Billing\Contracts\BillingProvider;
use App\Billing\Plan;
use App\Billing\Support\OwnerBillingLock;
use App\Exceptions\ApiException;
use App\Models\Subscription;
use App\Models\User;

/**
 * Cancels a paid subscription at the end of its period, or resumes it before
 * then. The provider's resulting state is applied at once; webhooks confirm it.
 */
final readonly class ScheduleCancellation
{
    public function __construct(
        private BillingProvider $provider,
        private SyncProviderSubscription $sync,
        private OwnerBillingLock $lock,
    ) {}

    public function handle(User $owner, bool $cancel): void
    {
        // One billing change per owner at a time.
        $this->lock->run($owner, function () use ($owner, $cancel): void {
            $this->perform($owner, $cancel);
        });
    }

    private function perform(User $owner, bool $cancel): void
    {
        $subscription = Subscription::query()->where('user_id', $owner->getKey())->first();

        if ($subscription?->provider !== $this->provider->name() || $subscription->provider_subscription_id === null) {
            throw new ApiException(
                'no_subscription',
                'You do not have a paid subscription.',
                409,
            );
        }

        if (! $this->provider->supports(Plan::from($owner->plan))) {
            throw new ApiException(
                'billing_unavailable',
                'Billing is not available right now. Try again later.',
                503,
            );
        }

        if ($subscription->cancel_at_period_end === $cancel) {
            // Already in the requested state: repeating the request is safe.
            return;
        }

        $this->sync->handle(
            $this->provider->name(),
            $this->provider->setCancelAtPeriodEnd($subscription->provider_subscription_id, $cancel),
        );
    }
}
