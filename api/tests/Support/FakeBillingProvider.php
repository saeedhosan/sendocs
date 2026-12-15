<?php

declare(strict_types=1);

namespace Tests\Support;

use App\Billing\Contracts\BillingProvider;
use App\Billing\Data\CheckoutSession;
use App\Billing\Data\PaymentIssue;
use App\Billing\Data\ProviderSubscription;
use App\Billing\Plan;
use App\Models\User;
use Throwable;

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

    /** @var array<string, PaymentIssue> Provider event ID to payment issue. */
    public array $eventPaymentIssues = [];

    /** @var list<string> */
    public array $cancelled = [];

    /** @var list<array{0: string, 1: bool}> */
    public array $cancelAtPeriodEndCalls = [];

    /** @var list<array{0: string, 1: Plan}> */
    public array $planChanges = [];

    /** Whether the provider declines the prorated upgrade payment. */
    public bool $declineUpgrades = false;

    /** Thrown by the next provider call that talks to the provider, if set. */
    public ?Throwable $failWith = null;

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
        $this->failIfAsked();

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

    public function paymentIssueForEvent(string $eventId): ?PaymentIssue
    {
        return $this->eventPaymentIssues[$eventId] ?? null;
    }

    public function cancelSubscriptionNow(string $subscriptionId): void
    {
        $this->cancelled[] = $subscriptionId;

        $current = $this->subscriptions[$subscriptionId];

        $this->subscriptions[$subscriptionId] = new ProviderSubscription(
            id: $current->id,
            customerId: $current->customerId,
            status: ProviderSubscription::STATUS_ENDED,
            plan: $current->plan,
            currentPeriodStart: $current->currentPeriodStart,
            currentPeriodEnd: $current->currentPeriodEnd,
            cancelAtPeriodEnd: false,
            userId: $current->userId,
        );
    }

    public function setCancelAtPeriodEnd(string $subscriptionId, bool $cancel): ProviderSubscription
    {
        $this->failIfAsked();

        $this->cancelAtPeriodEndCalls[] = [$subscriptionId, $cancel];

        $current = $this->subscriptions[$subscriptionId];

        return $this->subscriptions[$subscriptionId] = new ProviderSubscription(
            id: $current->id,
            customerId: $current->customerId,
            status: $current->status,
            plan: $current->plan,
            currentPeriodStart: $current->currentPeriodStart,
            currentPeriodEnd: $current->currentPeriodEnd,
            cancelAtPeriodEnd: $cancel,
            userId: $current->userId,
            failedPaymentAttempts: $current->failedPaymentAttempts,
        );
    }

    public function changePlan(string $subscriptionId, Plan $plan): ProviderSubscription
    {
        $this->failIfAsked();

        $this->planChanges[] = [$subscriptionId, $plan];

        $current = $this->subscriptions[$subscriptionId];
        $applies = $current->plan instanceof Plan && $plan->requestQuota() > $current->plan->requestQuota() && ! $this->declineUpgrades;

        if (! $applies) {
            return $current;
        }

        return $this->subscriptions[$subscriptionId] = new ProviderSubscription(
            id: $current->id,
            customerId: $current->customerId,
            status: $current->status,
            plan: $plan,
            currentPeriodStart: $current->currentPeriodStart,
            currentPeriodEnd: $current->currentPeriodEnd,
            cancelAtPeriodEnd: $current->cancelAtPeriodEnd,
            userId: $current->userId,
            failedPaymentAttempts: $current->failedPaymentAttempts,
        );
    }

    private function failIfAsked(): void
    {
        if ($this->failWith instanceof Throwable) {
            throw $this->failWith;
        }
    }
}
