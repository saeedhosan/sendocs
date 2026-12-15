<?php

declare(strict_types=1);

namespace App\Billing\Stripe;

use App\Exceptions\ApiException;
use Closure;
use Laravel\Cashier\Exceptions\CustomerAlreadyCreated;
use Laravel\Cashier\Exceptions\InvalidCustomer;
use Laravel\Cashier\Exceptions\SubscriptionUpdateFailure;
use Stripe\Exception\ExceptionInterface;

/**
 * Keeps Stripe's own error text, request IDs, and parameter names out of API
 * responses: a Stripe or Cashier failure is reported in full and answered
 * with a generic `502 billing_provider_error`.
 */
final class StripeErrorBoundary
{
    /**
     * @template T
     *
     * @param  Closure(): T  $call
     * @return T
     */
    public function run(Closure $call): mixed
    {
        try {
            return $call();
        } catch (ExceptionInterface|CustomerAlreadyCreated|InvalidCustomer|SubscriptionUpdateFailure $exception) {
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
