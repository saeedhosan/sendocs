<?php

declare(strict_types=1);

namespace App\Billing;

use App\Models\Subscription;

/**
 * The owner-facing billing state, derived from the Cashier subscription.
 */
enum SubscriptionStatus: string
{
    case Free      = 'free';
    case Active    = 'active';
    case PastDue   = 'past_due';
    case Canceling = 'canceling';
    case Disputed  = 'disputed';

    public static function of(?Subscription $subscription): self
    {
        return match (true) {
            ! $subscription instanceof Subscription,
            ! $subscription->valid(),
            ! $subscription->plan() instanceof Plan => self::Free,
            $subscription->isDisputed()             => self::Disputed,
            $subscription->pastDue()                => self::PastDue,
            $subscription->onGracePeriod()          => self::Canceling,
            default                                 => self::Active,
        };
    }
}
