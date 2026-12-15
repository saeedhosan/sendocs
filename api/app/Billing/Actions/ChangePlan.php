<?php

declare(strict_types=1);

namespace App\Billing\Actions;

use App\Billing\Plan;
use App\Billing\Stripe\StripeErrorBoundary;
use App\Billing\SubscriptionStatus;
use App\Billing\Support\OwnerBillingLock;
use App\Exceptions\ApiException;
use App\Models\Subscription;
use App\Models\User;
use Laravel\Cashier\Exceptions\IncompletePayment;
use Stripe\Exception\CardException;
use Stripe\StripeObject;

/**
 * Moves an active paid subscription between Pro and Max. An upgrade is
 * invoiced and charged at once, and only takes effect if that succeeds; a
 * downgrade starts at the next renewal through a Stripe subscription schedule.
 */
final readonly class ChangePlan
{
    public function __construct(
        private OwnerBillingLock $lock,
        private StripeErrorBoundary $stripe,
    ) {}

    public function handle(User $owner, Plan $plan): void
    {
        // One billing change per owner at a time.
        $this->lock->run($owner, function () use ($owner, $plan): void {
            $this->stripe->run(function () use ($owner, $plan): void {
                $this->perform($owner, $plan);
            });
        });
    }

    private function perform(User $owner, Plan $plan): void
    {
        $owner->refresh();

        $subscription = $owner->planSubscription();
        $current      = $subscription?->plan();

        if (! $subscription instanceof Subscription || $subscription->ended() || ! $current instanceof Plan) {
            throw new ApiException('no_subscription', 'You do not have a paid subscription.', 409);
        }

        if (SubscriptionStatus::of($subscription) !== SubscriptionStatus::Active) {
            throw new ApiException(
                'subscription_not_active',
                'Resume your subscription or settle its billing before changing plans.',
                409,
            );
        }

        $price = $plan->stripePrice();

        if ($price === null || ! $plan->isPurchasable()) {
            throw new ApiException('billing_unavailable', 'Billing is not available right now. Try again later.', 503);
        }

        // Any change replaces a previously scheduled downgrade.
        $this->releaseSchedule($subscription);

        if ($current === $plan) {
            return;
        }

        if ($plan->requestQuota() > $current->requestQuota()) {
            $this->upgrade($subscription, $price);

            return;
        }

        $this->scheduleDowngrade($subscription, $price);
    }

    private function upgrade(Subscription $subscription, string $price): void
    {
        try {
            // Stripe refuses the whole update when the prorated invoice cannot
            // be paid, so a declined card leaves the plan as it was.
            $subscription->errorIfPaymentFails()->swapAndInvoice($price);
        } catch (CardException|IncompletePayment $incompletePayment) {
            report($incompletePayment);

            throw $this->paymentFailed();
        }

        if ($subscription->stripe_price !== $price) {
            throw $this->paymentFailed();
        }
    }

    /**
     * Keep the current price until the period ends, then bill the new one.
     */
    private function scheduleDowngrade(Subscription $subscription, string $price): void
    {
        $stripe   = $subscription->owner->stripe();
        $remote   = $subscription->asStripeSubscription();
        $item     = $remote->items->data[0];
        $schedule = $stripe->subscriptionSchedules->create(['from_subscription' => $remote->id]);
        $phase    = $schedule->phases[0];

        $stripe->subscriptionSchedules->update($schedule->id, [
            'end_behavior'       => 'release',
            'proration_behavior' => 'none',
            'phases'             => [
                [
                    'items'      => [['price' => (string) $item->price->id, 'quantity' => 1]],
                    'start_date' => $phase->start_date,
                    'end_date'   => $phase->end_date,
                ],
                [
                    'items'    => [['price' => $price, 'quantity' => 1]],
                    'duration' => [
                        'interval'       => (string) $item->price->recurring->interval,
                        'interval_count' => (int) $item->price->recurring->interval_count,
                    ],
                ],
            ],
        ]);
    }

    private function releaseSchedule(Subscription $subscription): void
    {
        $schedule = $subscription->asStripeSubscription()->schedule;
        $id       = $schedule instanceof StripeObject ? $schedule['id'] : $schedule;

        if (is_string($id) && $id !== '') {
            $subscription->owner->stripe()->subscriptionSchedules->release($id);
        }
    }

    private function paymentFailed(): ApiException
    {
        return new ApiException(
            'payment_failed',
            'The payment for the upgrade did not go through, so your plan has not changed.',
            402,
        );
    }
}
