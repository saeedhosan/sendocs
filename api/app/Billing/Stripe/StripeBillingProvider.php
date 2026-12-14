<?php

declare(strict_types=1);

namespace App\Billing\Stripe;

use App\Billing\Contracts\BillingProvider;
use App\Billing\Data\CheckoutSession;
use App\Billing\Data\PaymentIssue;
use App\Billing\Data\ProviderSubscription;
use App\Billing\Plan;
use App\Models\User;
use Carbon\CarbonImmutable;
use InvalidArgumentException;
use RuntimeException;
use Stripe\Charge;
use Stripe\Dispute;
use Stripe\Invoice;
use Stripe\StripeClient;
use Stripe\StripeObject;
use Stripe\Subscription;

final readonly class StripeBillingProvider implements BillingProvider
{
    /**
     * @param  array<string, string|null>  $prices  Stripe price IDs keyed by plan value.
     */
    public function __construct(
        private StripeClient $stripe,
        private ?string $secret,
        private array $prices,
    ) {}

    public function name(): string
    {
        return 'stripe';
    }

    public function supports(Plan $plan): bool
    {
        return $plan->isPaid()
            && is_string($this->secret) && $this->secret !== ''
            && $this->priceFor($plan)                    !== null;
    }

    public function createCustomer(User $user): string
    {
        $customer = $this->stripe->customers->create([
            'email'    => $user->email,
            'name'     => $user->name,
            'metadata' => ['user_id' => (string) $user->getKey()],
        ]);

        return $customer->id;
    }

    public function createCheckoutSession(
        User $user,
        string $customerId,
        Plan $plan,
        string $successUrl,
        string $cancelUrl,
    ): CheckoutSession {
        $price = $this->priceFor($plan);

        if ($price === null || ! $plan->isPaid()) {
            throw new InvalidArgumentException("No Stripe price is configured for the {$plan->value} plan.");
        }

        $metadata = [
            'user_id' => (string) $user->getKey(),
            'plan'    => $plan->value,
        ];

        $session = $this->stripe->checkout->sessions->create([
            'mode'                => 'subscription',
            'customer'            => $customerId,
            'client_reference_id' => (string) $user->getKey(),
            'line_items'          => [['price' => $price, 'quantity' => 1]],
            'success_url'         => $successUrl,
            'cancel_url'          => $cancelUrl,
            'metadata'            => $metadata,
            'subscription_data'   => ['metadata' => $metadata],
        ]);

        if (! is_string($session->url) || $session->url === '') {
            throw new RuntimeException('Stripe did not return a checkout URL.');
        }

        return new CheckoutSession($session->id, $session->url);
    }

    public function subscriptionIdForEvent(string $eventId): ?string
    {
        $event  = $this->stripe->events->retrieve($eventId);
        $object = $event->data->object ?? null;

        if (! $object instanceof StripeObject) {
            return null;
        }

        $subscription = match (true) {
            $event->type === 'checkout.session.completed'           => $object['subscription']                                   ?? null,
            str_starts_with($event->type, 'customer.subscription.') => $object['id']                                             ?? null,
            str_starts_with($event->type, 'invoice.')               => $object['parent']['subscription_details']['subscription'] ?? null,
            default                                                 => null,
        };

        if ($subscription instanceof StripeObject) {
            $subscription = $subscription['id'] ?? null;
        }

        return is_string($subscription) && $subscription !== '' ? $subscription : null;
    }

    public function paymentIssueForEvent(string $eventId): ?PaymentIssue
    {
        $event  = $this->stripe->events->retrieve($eventId);
        $object = $event->data->object ?? null;
        $id     = $object instanceof StripeObject ? ($object['id'] ?? null) : null;

        if (! is_string($id) || $id === '') {
            return null;
        }

        if (str_starts_with($event->type, 'charge.dispute.')) {
            $dispute = $this->stripe->disputes->retrieve($id, ['expand' => ['charge']]);
            $charge  = $dispute->charge;

            $kind = match ($dispute->status) {
                Dispute::STATUS_WON, Dispute::STATUS_WARNING_CLOSED => PaymentIssue::DISPUTE_WON,
                Dispute::STATUS_LOST                                => PaymentIssue::DISPUTE_LOST,
                default                                             => PaymentIssue::DISPUTE_OPEN,
            };

            return $charge instanceof Charge ? $this->paymentIssue($charge, $kind) : null;
        }

        if ($event->type === 'charge.refunded') {
            $charge = $this->stripe->charges->retrieve($id);

            // Partial refunds are goodwill credits and leave the plan alone.
            return $charge->refunded ? $this->paymentIssue($charge, PaymentIssue::FULL_REFUND) : null;
        }

        return null;
    }

    public function cancelSubscriptionNow(string $subscriptionId): void
    {
        $this->stripe->subscriptions->cancel($subscriptionId, ['invoice_now' => false, 'prorate' => false]);
    }

    public function retrieveSubscription(string $subscriptionId): ProviderSubscription
    {
        return $this->toProviderSubscription(
            $this->stripe->subscriptions->retrieve($subscriptionId, ['expand' => ['latest_invoice']]),
        );
    }

    public function setCancelAtPeriodEnd(string $subscriptionId, bool $cancel): ProviderSubscription
    {
        return $this->toProviderSubscription($this->stripe->subscriptions->update($subscriptionId, [
            'cancel_at_period_end' => $cancel,
            'expand'               => ['latest_invoice'],
        ]));
    }

    private function toProviderSubscription(Subscription $subscription): ProviderSubscription
    {
        $item     = $subscription->items->data[0] ?? null;
        $customer = $subscription->customer;
        $userId   = $subscription->metadata['user_id'] ?? null;

        return new ProviderSubscription(
            id: $subscription->id,
            customerId: is_string($customer) ? $customer : (string) $customer->id,
            status: $this->status($subscription->status),
            plan: $item               === null ? null : $this->planForPrice((string) $item->price->id),
            currentPeriodStart: $item === null ? null : CarbonImmutable::createFromTimestamp($item->current_period_start),
            currentPeriodEnd: $item   === null ? null : CarbonImmutable::createFromTimestamp($item->current_period_end),
            cancelAtPeriodEnd: (bool) $subscription->cancel_at_period_end,
            userId: is_string($userId) && $userId !== '' ? $userId : null,
            failedPaymentAttempts: $this->failedPaymentAttempts($subscription),
        );
    }

    private function paymentIssue(Charge $charge, string $kind): ?PaymentIssue
    {
        $customer = $charge->customer;
        $customer = $customer instanceof StripeObject ? $customer['id'] : $customer;

        return is_string($customer) && $customer !== '' ? new PaymentIssue($customer, $kind) : null;
    }

    private function failedPaymentAttempts(Subscription $subscription): int
    {
        $invoice = $subscription->latest_invoice;

        if ($subscription->status !== Subscription::STATUS_PAST_DUE || ! $invoice instanceof Invoice) {
            return 0;
        }

        return $invoice->status === Invoice::STATUS_OPEN ? (int) $invoice->attempt_count : 0;
    }

    private function status(string $stripeStatus): string
    {
        return match ($stripeStatus) {
            Subscription::STATUS_ACTIVE, Subscription::STATUS_TRIALING => ProviderSubscription::STATUS_ACTIVE,
            Subscription::STATUS_PAST_DUE                              => ProviderSubscription::STATUS_PAST_DUE,
            Subscription::STATUS_CANCELED,
            Subscription::STATUS_UNPAID,
            Subscription::STATUS_INCOMPLETE_EXPIRED => ProviderSubscription::STATUS_ENDED,
            default                                 => ProviderSubscription::STATUS_PENDING,
        };
    }

    private function planForPrice(string $priceId): ?Plan
    {
        foreach ([Plan::Pro, Plan::Max] as $plan) {
            if ($this->priceFor($plan) === $priceId) {
                return $plan;
            }
        }

        return null;
    }

    private function priceFor(Plan $plan): ?string
    {
        $price = $this->prices[$plan->value] ?? null;

        return is_string($price) && $price !== '' ? $price : null;
    }
}
