<?php

declare(strict_types=1);

namespace App\Billing\Actions;

use App\Billing\Contracts\BillingProvider;
use App\Billing\Data\CheckoutSession;
use App\Billing\Plan;
use App\Billing\SubscriptionStatus;
use App\Billing\Support\OwnerBillingLock;
use App\Exceptions\ApiException;
use App\Models\Subscription;
use App\Models\User;
use Illuminate\Support\Facades\DB;

final readonly class StartCheckout
{
    public function __construct(
        private BillingProvider $provider,
        private OwnerBillingLock $lock,
    ) {}

    /**
     * Start a hosted checkout for a Free owner. The plan is applied later,
     * only from a verified provider event.
     */
    public function handle(User $owner, Plan $plan): CheckoutSession
    {
        // One billing change per owner at a time.
        return $this->lock->run($owner, fn (): CheckoutSession => $this->perform($owner, $plan));
    }

    private function perform(User $owner, Plan $plan): CheckoutSession
    {
        if (! $this->provider->supports($plan)) {
            throw new ApiException(
                'billing_unavailable',
                'Paid plans are not available right now. Try again later.',
                503,
            );
        }

        $customerId = DB::transaction(function () use ($owner): string {
            // The owner lock serializes checkout starts so one owner never
            // gets two provider customers.
            $lockedOwner = User::query()->whereKey($owner->getKey())->lockForUpdate()->firstOrFail();

            $subscription = Subscription::query()
                ->where('user_id', $lockedOwner->getKey())
                ->lockForUpdate()
                ->first() ?? $lockedOwner->subscription()->create(['status' => SubscriptionStatus::Free]);

            if ($subscription->status !== SubscriptionStatus::Free) {
                throw new ApiException(
                    'subscription_exists',
                    'You already have a paid subscription. Manage it from Billing & usage.',
                    409,
                );
            }

            if ($subscription->provider === $this->provider->name() && is_string($subscription->provider_customer_id)) {
                return $subscription->provider_customer_id;
            }

            $customerId = $this->provider->createCustomer($lockedOwner);

            $subscription->forceFill([
                'provider'             => $this->provider->name(),
                'provider_customer_id' => $customerId,
            ])->save();

            return $customerId;
        });

        $billingUrl = rtrim((string) config('app.url'), '/').'/account/billing';

        return $this->provider->createCheckoutSession(
            $owner,
            $customerId,
            $plan,
            $billingUrl.'?checkout=success',
            $billingUrl.'?checkout=cancelled',
        );
    }
}
