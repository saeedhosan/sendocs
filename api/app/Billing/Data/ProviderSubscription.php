<?php

declare(strict_types=1);

namespace App\Billing\Data;

use App\Billing\Plan;
use Carbon\CarbonImmutable;

/**
 * The provider's current view of a subscription, read back from the provider
 * rather than taken from an event payload.
 */
final readonly class ProviderSubscription
{
    public const string STATUS_ACTIVE = 'active';

    public const string STATUS_PAST_DUE = 'past_due';

    /** Ended for good: the owner returns to Free. */
    public const string STATUS_ENDED = 'ended';

    /** Not yet paid for, or paused: no change to access. */
    public const string STATUS_PENDING = 'pending';

    public function __construct(
        public string $id,
        public string $customerId,
        public string $status,
        public ?Plan $plan,
        public ?CarbonImmutable $currentPeriodStart,
        public ?CarbonImmutable $currentPeriodEnd,
        public bool $cancelAtPeriodEnd,
        public ?string $userId,
        /** Failed collection attempts on the latest unpaid invoice; 0 when paid. */
        public int $failedPaymentAttempts = 0,
    ) {}
}
