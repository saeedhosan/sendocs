<?php

declare(strict_types=1);

namespace App\Billing\Data;

/**
 * The provider's current view of a dispute or refund on a customer's payment,
 * read back from the provider rather than taken from an event payload.
 */
final readonly class PaymentIssue
{
    /** A dispute is open: paid entitlements are suspended. */
    public const string DISPUTE_OPEN = 'dispute_open';

    /** The dispute closed in the owner's favour: paid access is restored. */
    public const string DISPUTE_WON = 'dispute_won';

    /** The dispute was lost: the subscription ends. */
    public const string DISPUTE_LOST = 'dispute_lost';

    /** The payment was refunded in full: the subscription ends. */
    public const string FULL_REFUND = 'full_refund';

    public function __construct(
        public string $customerId,
        public string $kind,
    ) {}

    public function endsSubscription(): bool
    {
        return $this->kind === self::DISPUTE_LOST || $this->kind === self::FULL_REFUND;
    }
}
