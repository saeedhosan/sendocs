<?php

declare(strict_types=1);

namespace App\Billing\Contracts;

use App\Billing\Data\CheckoutSession;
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
}
