<?php

declare(strict_types=1);

namespace App\Billing\Actions;

use App\Billing\Plan;
use App\Billing\Stripe\StripeErrorBoundary;
use App\Billing\Stripe\StripeHostedPage;
use App\Billing\Support\OwnerBillingLock;
use App\Exceptions\ApiException;
use App\Models\Subscription;
use App\Models\User;
use Laravel\Cashier\Checkout;
use RuntimeException;
use Stripe\Subscription as StripeSubscription;

final readonly class StartCheckout
{
    public function __construct(
        private OwnerBillingLock $lock,
        private StripeErrorBoundary $stripe,
    ) {}

    /**
     * Start a Stripe-hosted Checkout for an owner without a paid plan. The
     * plan is applied later, only from a verified Stripe webhook.
     */
    public function handle(User $owner, Plan $plan): string
    {
        // One billing change per owner at a time, so one owner never gets
        // two Stripe customers or two open Checkout sessions.
        return $this->lock->run($owner, fn (): string => $this->stripe->run(
            fn (): string => $this->perform($owner, $plan),
        ));
    }

    private function perform(User $owner, Plan $plan): string
    {
        $price = $plan->stripePrice();

        if ($price === null || ! $plan->isPurchasable()) {
            throw new ApiException(
                'billing_unavailable',
                'Paid plans are not available right now. Try again later.',
                503,
            );
        }

        $owner->refresh();

        if ($owner->planSubscription()?->ended() === false) {
            throw $this->subscriptionExists();
        }

        $customer = $owner->createOrGetStripeCustomer([
            'metadata' => ['user_id' => (string) $owner->getKey()],
        ]);

        // A paid Checkout's webhook may not have arrived yet, so Stripe itself
        // is asked whether the customer already has a live subscription.
        $remote = $owner->stripe()->subscriptions->all([
            'customer' => $customer->id,
            'status'   => 'all',
            'limit'    => 100,
        ]);

        foreach ($remote->data as $subscription) {
            if (! in_array($subscription->status, [StripeSubscription::STATUS_CANCELED, StripeSubscription::STATUS_INCOMPLETE_EXPIRED], true)) {
                throw $this->subscriptionExists();
            }
        }

        // Paying in two open Checkout tabs would create two subscriptions, so
        // only the newest session can be completed.
        $open = $owner->stripe()->checkout->sessions->all([
            'customer' => $customer->id,
            'status'   => 'open',
            'limit'    => 100,
        ]);

        foreach ($open->data as $stale) {
            $owner->stripe()->checkout->sessions->expire($stale->id);
        }

        $billingUrl = rtrim((string) config('app.url'), '/').'/account/billing';

        /** @var Checkout $checkout */
        $checkout = $owner->newSubscription(Subscription::DEFAULT, $price)
            ->withMetadata(['user_id' => (string) $owner->getKey(), 'plan' => $plan->value])
            ->checkout([
                'client_reference_id' => (string) $owner->getKey(),
                'success_url'         => $billingUrl.'?checkout=success',
                'cancel_url'          => $billingUrl.'?checkout=cancelled',
            ]);

        $url = $checkout->asStripeCheckoutSession()->url;

        if (! is_string($url) || ! StripeHostedPage::Checkout->isValidUrl($url)) {
            // The browser is sent to this URL, so only Stripe's own Checkout host is accepted.
            report(new RuntimeException('Stripe did not return a checkout.stripe.com URL.'));

            throw new ApiException(
                'billing_provider_error',
                'We could not reach our payment provider. Nothing has changed; try again in a moment.',
                502,
            );
        }

        return $url;
    }

    private function subscriptionExists(): ApiException
    {
        return new ApiException(
            'subscription_exists',
            'You already have a paid subscription. Manage it from Billing & usage.',
            409,
        );
    }
}
