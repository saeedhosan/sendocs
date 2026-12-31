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
use RuntimeException;
use Stripe\Exception\InvalidRequestException;

/**
 * Opens Stripe's Customer Portal, where a paying owner changes plan, cancels,
 * resumes, and updates payment details. Stripe's resulting subscription
 * changes reach Sendocs through webhooks.
 */
final readonly class OpenCustomerPortal
{
    public function __construct(
        private OwnerBillingLock $lock,
        private StripeErrorBoundary $stripe,
    ) {}

    /**
     * The portal's URL. With a plan to switch to, it opens on Stripe's page
     * that confirms the change.
     */
    public function handle(User $owner, ?Plan $switchTo = null): string
    {
        // Shares the per-owner lock with Checkout, so the portal cannot open
        // while a Checkout is being started for the same owner.
        return $this->lock->run($owner, fn (): string => $this->perform($owner, $switchTo));
    }

    private function perform(User $owner, ?Plan $switchTo): string
    {
        $secret = config('cashier.secret');

        if (! is_string($secret) || $secret === '') {
            throw new ApiException('billing_unavailable', 'Billing is not available right now. Try again later.', 503);
        }

        if (! $owner->hasStripeId()) {
            throw new ApiException('no_subscription', 'You do not have a paid subscription.', 409);
        }

        $returnUrl = config('app.web_url').'/account/billing';
        $url       = $this->stripe->run(fn (): string => $this->portalUrl($owner, $returnUrl, $switchTo));

        if (! StripeHostedPage::CustomerPortal->isValidUrl($url)) {
            // The browser is sent to this URL, so only Stripe's own portal host is accepted.
            report(new RuntimeException('Stripe did not return a billing.stripe.com URL.'));

            throw new ApiException(
                'billing_provider_error',
                'We could not reach our payment provider. Nothing has changed; try again in a moment.',
                502,
            );
        }

        return $url;
    }

    private function portalUrl(User $owner, string $returnUrl, ?Plan $switchTo): string
    {
        $flow = $switchTo instanceof Plan ? $this->confirmSwitch($owner, $switchTo, $returnUrl) : null;

        if ($flow !== null) {
            try {
                return $owner->billingPortalUrl($returnUrl, ['flow_data' => $flow]);
            } catch (InvalidRequestException $exception) {
                // Stripe cannot confirm this change, for example while a
                // downgrade is already scheduled. The portal's home page still
                // shows the owner what they can do.
                report($exception);
            }
        }

        return $owner->billingPortalUrl($returnUrl);
    }

    /**
     * The portal flow that confirms a plan change, or null when there is no
     * change to confirm.
     *
     * @return array<string, mixed>|null
     */
    private function confirmSwitch(User $owner, Plan $plan, string $returnUrl): ?array
    {
        $subscription = $owner->planSubscription();
        $price        = $plan->stripePrice();

        if (! $subscription instanceof Subscription || $price === null || $subscription->stripe_price === $price) {
            return null;
        }

        if (! $subscription->active() || $subscription->canceled()) {
            return null;
        }

        return [
            'type'                        => 'subscription_update_confirm',
            'subscription_update_confirm' => [
                'subscription' => $subscription->stripe_id,
                'items'        => [['id' => $subscription->items()->value('stripe_id'), 'price' => $price, 'quantity' => 1]],
            ],
            'after_completion' => ['type' => 'redirect', 'redirect' => ['return_url' => $returnUrl]],
        ];
    }
}
