<?php

declare(strict_types=1);

namespace App\Billing\Stripe;

use App\Billing\Contracts\BillingProvider;
use App\Billing\Data\CheckoutSession;
use App\Billing\Plan;
use App\Models\User;
use InvalidArgumentException;
use RuntimeException;
use Stripe\StripeClient;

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

    private function priceFor(Plan $plan): ?string
    {
        $price = $this->prices[$plan->value] ?? null;

        return is_string($price) && $price !== '' ? $price : null;
    }
}
