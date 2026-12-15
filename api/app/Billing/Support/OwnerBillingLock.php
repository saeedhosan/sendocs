<?php

declare(strict_types=1);

namespace App\Billing\Support;

use App\Exceptions\ApiException;
use App\Models\User;
use Closure;
use Illuminate\Support\Facades\Cache;

/**
 * Lets one billing change run per owner at a time. A double click, a retry,
 * or a second tab gets 409 instead of a second Checkout session, a second
 * prorated invoice, or a cancel racing a plan change at Stripe.
 */
final class OwnerBillingLock
{
    /** Longer than the slowest provider round trips one action makes. */
    public const int SECONDS = 30;

    /**
     * @template T
     *
     * @param  Closure(): T  $action
     * @return T
     */
    public function run(User $owner, Closure $action): mixed
    {
        $lock = Cache::lock('billing:owner:'.$owner->getKey(), self::SECONDS);

        if (! $lock->get()) {
            throw new ApiException(
                'billing_in_progress',
                'Another billing change is still in progress. Wait a moment, then try again.',
                409,
            );
        }

        try {
            return $action();
        } finally {
            $lock->release();
        }
    }
}
