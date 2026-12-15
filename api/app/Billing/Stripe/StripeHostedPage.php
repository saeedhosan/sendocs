<?php

declare(strict_types=1);

namespace App\Billing\Stripe;

/**
 * The Stripe-hosted pages the browser is sent to. Their URLs come back from
 * the Stripe API, and only a plain https link to Stripe's own host passes.
 */
enum StripeHostedPage: string
{
    case Checkout       = 'checkout.stripe.com';
    case CustomerPortal = 'billing.stripe.com';

    /**
     * Whether a URL is a plain https link to this page's host, with no
     * credentials or port that could point the browser elsewhere.
     */
    public function isValidUrl(mixed $url): bool
    {
        $parts = is_string($url) ? parse_url($url) : false;

        return is_array($parts)
            && ($parts['scheme'] ?? null) === 'https'
            && ($parts['host'] ?? null)   === $this->value
            && ! isset($parts['user'])
            && ! isset($parts['pass'])
            && ! isset($parts['port']);
    }
}
