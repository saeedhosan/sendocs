<?php

declare(strict_types=1);

namespace App\Billing\Actions;

use App\Billing\Contracts\BillingProvider;
use App\Billing\Plan;
use App\Billing\SubscriptionStatus;
use App\Billing\Support\OwnerBillingLock;
use App\Exceptions\ApiException;
use App\Models\Subscription;
use App\Models\User;

/**
 * Moves an active paid subscription between Pro and Max. The provider's
 * resulting state is applied at once; webhooks confirm it.
 */
final readonly class ChangePlan
{
    public function __construct(
        private BillingProvider $provider,
        private SyncProviderSubscription $sync,
        private OwnerBillingLock $lock,
    ) {}

    public function handle(User $owner, Plan $plan): void
    {
        // One billing change per owner at a time.
        $this->lock->run($owner, function () use ($owner, $plan): void {
            $this->perform($owner, $plan);
        });
    }

    private function perform(User $owner, Plan $plan): void
    {
        $subscription = Subscription::query()->where('user_id', $owner->getKey())->first();

        if ($subscription?->provider !== $this->provider->name() || $subscription->provider_subscription_id === null) {
            throw new ApiException('no_subscription', 'You do not have a paid subscription.', 409);
        }

        if ($subscription->status !== SubscriptionStatus::Active) {
            throw new ApiException(
                'subscription_not_active',
                'Resume your subscription or settle its billing before changing plans.',
                409,
            );
        }

        if (! $this->provider->supports($plan)) {
            throw new ApiException('billing_unavailable', 'Billing is not available right now. Try again later.', 503);
        }

        $isUpgrade = $plan->requestQuota() > Plan::from($owner->plan)->requestQuota();
        $remote    = $this->provider->changePlan($subscription->provider_subscription_id, $plan);

        $this->sync->handle($this->provider->name(), $remote);

        if ($isUpgrade && $remote->plan !== $plan) {
            throw new ApiException(
                'payment_failed',
                'The payment for the upgrade did not go through, so your plan has not changed.',
                402,
            );
        }
    }
}
