<?php

declare(strict_types=1);

namespace App\Billing\Services;

use App\Exceptions\ApiException;
use App\Models\Subscription;
use App\Models\User;
use Illuminate\Support\Carbon;

/**
 * Request-creation quota. Free usage is lifetime and lives on the user; paid
 * usage is per billing period and lives on the subscription record.
 */
final readonly class RequestQuota
{
    /** @return array{used: int, limit: int, remaining: int, resetsAt: Carbon|null} */
    public function usage(User $owner): array
    {
        $plan = $owner->effectivePlan();

        if ($plan->isPaid()) {
            $subscription = $this->subscription($owner);
            $used         = $subscription->requests_used;
            $resetsAt     = $subscription->current_period_end;
        } else {
            $used     = $owner->free_requests_used;
            $resetsAt = null;
        }

        $limit = $plan->requestQuota();

        return [
            'used'      => $used,
            'limit'     => $limit,
            'remaining' => max(0, $limit - $used),
            'resetsAt'  => $resetsAt,
        ];
    }

    /**
     * Throw when the owner has no request creations left. The caller must hold
     * the owner's row lock so concurrent creates cannot overspend the quota.
     */
    public function ensureAvailable(User $lockedOwner): void
    {
        if ($this->usage($lockedOwner)['remaining'] <= 0) {
            throw new ApiException(
                'request_creation_quota_exhausted',
                'You have used all request creations available on your current plan.',
                409,
            );
        }
    }

    /**
     * Record one successful request creation inside the creating transaction.
     */
    public function consume(User $lockedOwner): void
    {
        if ($lockedOwner->effectivePlan()->isPaid()) {
            $this->subscription($lockedOwner)->increment('requests_used');

            return;
        }

        $lockedOwner->increment('free_requests_used');
    }

    private function subscription(User $owner): Subscription
    {
        $subscription = $owner->subscription;

        if ($subscription === null) {
            $subscription = $owner->subscription()->firstOrCreate([]);
            $owner->setRelation('subscription', $subscription);
        }

        return $subscription;
    }
}
