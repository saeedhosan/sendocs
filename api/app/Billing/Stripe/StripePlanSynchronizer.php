<?php

declare(strict_types=1);

namespace App\Billing\Stripe;

use App\Billing\Plan;
use InvalidArgumentException;
use RuntimeException;
use Stripe\StripeClient;
use Stripe\StripeObject;

final class StripePlanSynchronizer
{
    /**
     * Create or reuse the Sendocs products and monthly prices.
     *
     * @return list<array{plan: string, product_id: ?string, price_id: ?string, ready: bool, changed: bool}>
     */
    public function synchronize(StripeClient $stripe, bool $write): array
    {
        $results = [];

        foreach ([Plan::Pro, Plan::Max] as $plan) {
            $product = $this->product($stripe, $plan);

            if ($product instanceof StripeObject === false && $write) {
                $product = $stripe->products->create([
                    'name'        => $this->productName($plan),
                    'description' => $this->productDescription($plan),
                    'metadata'    => ['sendocs_plan' => $plan->value],
                ], ['idempotency_key' => 'sendocs-product-'.$plan->value.'-v1']);
                $changed = true;
            } else {
                $changed = false;
            }

            if ($product === null) {
                $results[] = [
                    'plan'       => $plan->value,
                    'product_id' => null,
                    'price_id'   => null,
                    'ready'      => false,
                    'changed'    => false,
                ];

                continue;
            }

            if ($write && (
                $product->active                                !== true
                || $product->name                               !== $this->productName($plan)
                || $product->description                        !== $this->productDescription($plan)
                || ($product->metadata['sendocs_plan'] ?? null) !== $plan->value
            )) {
                $product = $stripe->products->update($product->id, [
                    'active'      => true,
                    'name'        => $this->productName($plan),
                    'description' => $this->productDescription($plan),
                    'metadata'    => ['sendocs_plan' => $plan->value],
                ]);
                $changed = true;
            }

            $configuredPrice = config('services.stripe.prices.'.$plan->value);
            $price           = $this->matchingPrice(
                $stripe,
                $product->id,
                $plan,
                is_string($configuredPrice) ? $configuredPrice : null,
            );

            if ($price instanceof StripeObject === false && $write) {
                $price = $stripe->prices->create([
                    'product'     => $product->id,
                    'currency'    => 'usd',
                    'unit_amount' => $this->amount($plan),
                    'recurring'   => ['interval' => 'month', 'interval_count' => 1],
                    'metadata'    => ['sendocs_plan' => $plan->value],
                ], ['idempotency_key' => 'sendocs-price-'.$product->id.'-'.$plan->value.'-usd-'.$this->amount($plan).'-monthly-v1']);
                $changed = true;
            }

            $results[] = [
                'plan'       => $plan->value,
                'product_id' => $product->id,
                'price_id'   => $price?->id,
                'ready'      => $price !== null && $product->active === true,
                'changed'    => $changed,
            ];
        }

        return $results;
    }

    private function product(StripeClient $stripe, Plan $plan): ?StripeObject
    {
        $matches = [];

        foreach ($stripe->products->all(['limit' => 100])->autoPagingIterator() as $product) {
            if (($product->metadata['sendocs_plan'] ?? null) === $plan->value) {
                $matches[] = $product;
            }
        }

        if (count($matches) > 1) {
            throw new RuntimeException("More than one Stripe product is marked for the {$plan->value} plan.");
        }

        return $matches[0] ?? null;
    }

    private function matchingPrice(StripeClient $stripe, string $productId, Plan $plan, ?string $configuredPriceId): ?StripeObject
    {
        $matching = null;

        foreach ($stripe->prices->all(['product' => $productId, 'active' => true, 'limit' => 100])->autoPagingIterator() as $price) {
            if (
                $price->currency                               === 'usd'
                && $price->unit_amount                         === $this->amount($plan)
                && ($price->recurring->interval ?? null)       === 'month'
                && ($price->recurring->interval_count ?? null) === 1
            ) {
                if ($price->id === $configuredPriceId) {
                    return $price;
                }

                $matching ??= $price;
            }
        }

        return $matching;
    }

    private function amount(Plan $plan): int
    {
        return match ($plan) {
            Plan::Pro  => 1000,
            Plan::Max  => 2000,
            Plan::Free => throw new InvalidArgumentException('The Free plan has no Stripe price.'),
        };
    }

    private function productName(Plan $plan): string
    {
        return 'Sendocs '.ucfirst($plan->value);
    }

    private function productDescription(Plan $plan): string
    {
        return match ($plan) {
            Plan::Pro  => 'Sendocs Pro monthly subscription.',
            Plan::Max  => 'Sendocs Max monthly subscription.',
            Plan::Free => throw new InvalidArgumentException('The Free plan has no Stripe product.'),
        };
    }
}
