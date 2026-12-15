<?php

declare(strict_types=1);

namespace Tests\Support;

use App\Billing\Contracts\BillingProvider;
use App\Billing\Data\CheckoutSession;
use App\Billing\Data\ProviderSubscription;
use App\Billing\Plan;
use App\Models\User;

/**
 * An in-memory billing provider that records what the application asked for.
 */
final class FakeBillingProvider implements BillingProvider
{
    /** @var list<string> */
    public array $customersCreated = [];

    /** @var list<array{customerId: string, plan: Plan, successUrl: string, cancelUrl: string}> */
    public array $checkouts = [];

    /** @var array<string, string> Provider event ID to subscription ID. */
    public array $eventSubscriptions = [];

    /** @var array<string, ProviderSubscription> */
    public array $subscriptions = [];

    public function __construct(public bool $available = true) {}

    public function name(): string
    {
        return 'stripe';
    }

    public function supports(Plan $plan): bool
    {
        return $this->available && $plan->isPaid();
    }

    public function createCustomer(User $user): string
    {
        $customerId               = 'cus_fake_'.(count($this->customersCreated) + 1);
        $this->customersCreated[] = $customerId;

        return $customerId;
    }

    public function createCheckoutSession(
        User $user,
        string $customerId,
        Plan $plan,
        string $successUrl,
        string $cancelUrl,
    ): CheckoutSession {
        $this->checkouts[] = [
            'customerId' => $customerId,
            'plan'       => $plan,
            'successUrl' => $successUrl,
            'cancelUrl'  => $cancelUrl,
        ];

        $id = 'cs_fake_'.count($this->checkouts);

        return new CheckoutSession($id, 'https://checkout.stripe.test/'.$id);
    }

    public function subscriptionIdForEvent(string $eventId): ?string
    {
        return $this->eventSubscriptions[$eventId] ?? null;
    }

    public function retrieveSubscription(string $subscriptionId): ProviderSubscription
    {
        return $this->subscriptions[$subscriptionId];
    }
}
