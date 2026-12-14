<?php

declare(strict_types=1);

namespace App\Billing\Contracts;

use App\Billing\Data\CheckoutSession;
use App\Billing\Data\PaymentIssue;
use App\Billing\Data\ProviderSubscription;
use App\Billing\Plan;
use App\Models\User;

/**
 * The boundary between Sendocs and a payment provider. Stripe is the first
 * implementation; another provider can be added behind the same contract.
 */
interface BillingProvider
{
    /**
     * The identifier stored in subscriptions.provider.
     */
    public function name(): string;

    /**
     * Whether the provider has the credentials and price for this plan.
     */
    public function supports(Plan $plan): bool;

    /**
     * Create the provider customer for an owner and return its identifier.
     */
    public function createCustomer(User $user): string;

    /**
     * Start a hosted checkout for a paid plan. Access is granted later, from
     * verified provider events, never from the checkout redirect.
     */
    public function createCheckoutSession(
        User $user,
        string $customerId,
        Plan $plan,
        string $successUrl,
        string $cancelUrl,
    ): CheckoutSession;

    /**
     * Read a verified event back from the provider and return the ID of the
     * subscription it concerns, or null when it concerns none.
     */
    public function subscriptionIdForEvent(string $eventId): ?string;

    /**
     * Read the subscription's current state from the provider.
     */
    public function retrieveSubscription(string $subscriptionId): ProviderSubscription;

    /**
     * Read a verified dispute or refund event back from the provider and
     * return the payment's current state, or null when nothing applies.
     */
    public function paymentIssueForEvent(string $eventId): ?PaymentIssue;

    /**
     * End the subscription at once, without a refund or proration.
     */
    public function cancelSubscriptionNow(string $subscriptionId): void;

    /**
     * Schedule or withdraw cancellation at the end of the current period and
     * return the subscription's resulting state.
     */
    public function setCancelAtPeriodEnd(string $subscriptionId, bool $cancel): ProviderSubscription;

    /**
     * Move a subscription to another paid plan: an upgrade is charged the
     * prorated difference and applies once paid; a downgrade is scheduled for
     * the next renewal. Choosing the current plan withdraws a scheduled
     * downgrade. Returns the subscription's resulting state.
     */
    public function changePlan(string $subscriptionId, Plan $plan): ProviderSubscription;
}
