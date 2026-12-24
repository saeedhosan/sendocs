<?php

declare(strict_types=1);

namespace App\Billing\Services;

use App\Billing\Notifications\PlanCancellationScheduledNotification;
use App\Billing\Notifications\PlanChangedNotification;
use App\Billing\Notifications\PlanEndedNotification;
use App\Billing\Plan;
use App\Models\Subscription;
use App\Models\User;
use Illuminate\Notifications\Notification as BaseNotification;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Notification;

/**
 * Emails the owner when their plan changes, is set to end, or has ended.
 *
 * The subscription records the price and end date last announced. Comparing
 * against those, under a lock, sends one email per change however often, or
 * in whatever order, Stripe delivers its events.
 */
final class PlanChangeAnnouncer
{
    public function announce(string $stripeSubscriptionId): void
    {
        DB::transaction(function () use ($stripeSubscriptionId): void {
            $ownerId = Subscription::query()->where('stripe_id', $stripeSubscriptionId)->value('user_id');

            // Lock order matches request creation: owner first, then subscription.
            $owner        = User::query()->whereKey($ownerId)->lockForUpdate()->first();
            $subscription = Subscription::query()->where('stripe_id', $stripeSubscriptionId)->lockForUpdate()->first();

            // Only the owner's newest subscription carries their plan.
            if (! $owner instanceof User
                || ! $subscription instanceof Subscription
                || $owner->planSubscription()?->is($subscription) !== true) {
                return;
            }

            $notifications = $subscription->valid()
                ? $this->validChanges($subscription)
                : $this->endedChanges($subscription);

            $subscription->save();

            foreach ($notifications as $notification) {
                DB::afterCommit(fn () => Notification::route('mail', $owner->email)->notify($notification));
            }
        });
    }

    /** @return list<BaseNotification> */
    private function validChanges(Subscription $subscription): array
    {
        $plan = $subscription->plan();

        // An unknown price grants nothing, so there is no plan to announce yet.
        if (! $plan instanceof Plan) {
            return [];
        }

        $announcedPrice = $subscription->announced_price;
        $announcedEnd   = $subscription->announced_ends_at;
        $endsAt         = $subscription->ends_at;
        $notifications  = [];

        if ($announcedPrice !== $subscription->stripe_price
            && ($announcedPrice === null || Plan::forStripePrice($announcedPrice) !== $plan)) {
            $notifications[] = new PlanChangedNotification($plan);
        }

        if ($endsAt !== null && $announcedEnd?->getTimestamp() !== $endsAt->getTimestamp()) {
            $notifications[] = new PlanCancellationScheduledNotification($plan, $endsAt->toImmutable());
        }

        // A resumed plan clears the end date, so cancelling again is announced.
        $subscription->announced_price   = $subscription->stripe_price;
        $subscription->announced_ends_at = $endsAt;

        return $notifications;
    }

    /** @return list<BaseNotification> */
    private function endedChanges(Subscription $subscription): array
    {
        // Never announced means it never granted a plan, such as an unpaid checkout.
        if ($subscription->announced_price === null) {
            return [];
        }

        $subscription->announced_price   = null;
        $subscription->announced_ends_at = null;

        return [new PlanEndedNotification];
    }
}
