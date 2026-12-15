<?php

declare(strict_types=1);

namespace App\Billing\Stripe;

use App\Billing\Contracts\BillingProvider;
use App\Billing\Data\CheckoutSession;
use App\Billing\Data\PaymentIssue;
use App\Billing\Data\ProviderSubscription;
use App\Billing\Plan;
use App\Exceptions\ApiException;
use App\Models\User;
use Closure;
use Stripe\Exception\ExceptionInterface;

/**
 * Keeps Stripe's own error text, request IDs, and parameter names out of API
 * responses: a Stripe failure is reported in full and answered with a generic
 * `502 billing_provider_error`.
 */
final readonly class StripeErrorBoundary implements BillingProvider
{
    public function __construct(private BillingProvider $stripe) {}

    public function name(): string
    {
        return $this->stripe->name();
    }

    public function supports(Plan $plan): bool
    {
        return $this->stripe->supports($plan);
    }

    public function createCustomer(User $user): string
    {
        return $this->guard(fn (): string => $this->stripe->createCustomer($user));
    }

    public function createCheckoutSession(User $user, string $customerId, Plan $plan, string $successUrl, string $cancelUrl): CheckoutSession
    {
        return $this->guard(fn (): CheckoutSession => $this->stripe->createCheckoutSession($user, $customerId, $plan, $successUrl, $cancelUrl));
    }

    public function subscriptionIdForEvent(string $eventId): ?string
    {
        return $this->guard(fn (): ?string => $this->stripe->subscriptionIdForEvent($eventId));
    }

    public function retrieveSubscription(string $subscriptionId): ProviderSubscription
    {
        return $this->guard(fn (): ProviderSubscription => $this->stripe->retrieveSubscription($subscriptionId));
    }

    public function paymentIssueForEvent(string $eventId): ?PaymentIssue
    {
        return $this->guard(fn (): ?PaymentIssue => $this->stripe->paymentIssueForEvent($eventId));
    }

    public function cancelSubscriptionNow(string $subscriptionId): void
    {
        $this->guard(function () use ($subscriptionId): null {
            $this->stripe->cancelSubscriptionNow($subscriptionId);

            return null;
        });
    }

    public function setCancelAtPeriodEnd(string $subscriptionId, bool $cancel): ProviderSubscription
    {
        return $this->guard(fn (): ProviderSubscription => $this->stripe->setCancelAtPeriodEnd($subscriptionId, $cancel));
    }

    public function changePlan(string $subscriptionId, Plan $plan): ProviderSubscription
    {
        return $this->guard(fn (): ProviderSubscription => $this->stripe->changePlan($subscriptionId, $plan));
    }

    /**
     * @template T
     *
     * @param  Closure(): T  $call
     * @return T
     */
    private function guard(Closure $call): mixed
    {
        try {
            return $call();
        } catch (ExceptionInterface $exception) {
            report($exception);

            throw new ApiException(
                'billing_provider_error',
                'We could not reach our payment provider. Nothing has changed; try again in a moment.',
                502,
                previous: $exception,
            );
        }
    }
}
