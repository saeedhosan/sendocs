<?php

declare(strict_types=1);

namespace App\Billing\Actions;

use App\Billing\Stripe\StripeErrorBoundary;
use App\Billing\Stripe\StripeHostedPage;
use App\Billing\Support\OwnerBillingLock;
use App\Exceptions\ApiException;
use App\Models\User;
use RuntimeException;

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

    public function handle(User $owner): string
    {
        // Shares the per-owner lock with Checkout, so the portal cannot open
        // while a Checkout is being started for the same owner.
        return $this->lock->run($owner, fn (): string => $this->perform($owner));
    }

    private function perform(User $owner): string
    {
        $secret = config('cashier.secret');

        if (! is_string($secret) || $secret === '') {
            throw new ApiException('billing_unavailable', 'Billing is not available right now. Try again later.', 503);
        }

        if (! $owner->hasStripeId()) {
            throw new ApiException('no_subscription', 'You do not have a paid subscription.', 409);
        }

        $returnUrl = rtrim((string) config('app.url'), '/').'/account/billing';
        $url       = $this->stripe->run(fn (): string => $owner->billingPortalUrl($returnUrl));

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
}
