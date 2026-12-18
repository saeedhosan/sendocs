<?php

declare(strict_types=1);

namespace App\Billing\Stripe;

use App\Billing\Plan;
use Illuminate\Support\Facades\Cache;
use Laravel\Cashier\Cashier;
use Throwable;

final class StripePriceCatalog
{
    public function priceFor(Plan $plan): ?string
    {
        if (! $plan->isPaid()) {
            return null;
        }

        $secret = config('cashier.secret');

        if (! is_string($secret) || $secret === '') {
            return null;
        }

        try {
            return Cache::remember('stripe.catalog.price.'.$plan->value, now()->addHour(), function () use ($plan): ?string {
                foreach (Cashier::stripe()->prices->all(['active' => true, 'limit' => 100])->autoPagingIterator() as $price) {
                    if (($price->metadata['sendocs_plan'] ?? null) === $plan->value
                        && $price->currency                        === 'usd'
                        && $price->unit_amount                     === match ($plan) {
                            Plan::Pro  => 1000,
                            Plan::Max  => 2000,
                            Plan::Free => 0,
                        }
                        && ($price->recurring->interval ?? null) === 'month') {
                        return $price->id;
                    }
                }

                return null;
            });
        } catch (Throwable) {
            return null;
        }
    }

    public function planForPrice(string $priceId): ?Plan
    {
        $cached = Cache::get('stripe.catalog.plan.'.$priceId);

        if (is_string($cached)) {
            return Plan::tryFrom($cached);
        }

        try {
            $price = Cashier::stripe()->prices->retrieve($priceId);
            $plan  = Plan::tryFrom((string) ($price->metadata['sendocs_plan'] ?? ''));

            if ($plan?->isPaid() === true) {
                $this->rememberPrice($priceId, $plan);

                return $plan;
            }
        } catch (Throwable) {
            return null;
        }

        return null;
    }

    public function rememberPrice(string $priceId, Plan $plan): void
    {
        Cache::put('stripe.catalog.plan.'.$priceId, $plan->value, now()->addDay());
    }
}
