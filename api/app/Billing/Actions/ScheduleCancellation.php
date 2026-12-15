<?php

declare(strict_types=1);

namespace App\Billing\Actions;

use App\Billing\Stripe\StripeErrorBoundary;
use App\Billing\Support\OwnerBillingLock;
use App\Exceptions\ApiException;
use App\Models\Subscription;
use App\Models\User;

/**
 * Cancels a paid subscription at the end of its period, or resumes it before
 * then. Stripe's resulting state is applied at once; webhooks confirm it.
 */
final readonly class ScheduleCancellation
{
    public function __construct(
        private OwnerBillingLock $lock,
        private StripeErrorBoundary $stripe,
    ) {}

    public function handle(User $owner, bool $cancel): void
    {
        // One billing change per owner at a time.
        $this->lock->run($owner, function () use ($owner, $cancel): void {
            $this->stripe->run(function () use ($owner, $cancel): void {
                $this->perform($owner, $cancel);
            });
        });
    }

    private function perform(User $owner, bool $cancel): void
    {
        $owner->refresh();

        $subscription = $owner->planSubscription();

        if (! $subscription instanceof Subscription || $subscription->ended()) {
            throw new ApiException('no_subscription', 'You do not have a paid subscription.', 409);
        }

        $secret = config('cashier.secret');

        if (! is_string($secret) || $secret === '') {
            throw new ApiException('billing_unavailable', 'Billing is not available right now. Try again later.', 503);
        }

        if ($subscription->onGracePeriod() === $cancel) {
            // Already in the requested state: repeating the request is safe.
            return;
        }

        if ($cancel) {
            $subscription->cancel();

            return;
        }

        $subscription->resume();
    }
}
