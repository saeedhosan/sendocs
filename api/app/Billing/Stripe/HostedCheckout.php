<?php

declare(strict_types=1);

namespace App\Billing\Stripe;

final class HostedCheckout
{
    /** The only host that Stripe-hosted Checkout is served from. */
    public const string HOST = 'checkout.stripe.com';

    /**
     * Whether a URL is a plain https link to Stripe-hosted Checkout, with no
     * credentials or port that could point the browser elsewhere.
     */
    public static function isValidUrl(mixed $url): bool
    {
        $parts = is_string($url) ? parse_url($url) : false;

        return is_array($parts)
            && ($parts['scheme'] ?? null) === 'https'
            && ($parts['host'] ?? null)   === self::HOST
            && ! isset($parts['user'])
            && ! isset($parts['pass'])
            && ! isset($parts['port']);
    }
}
