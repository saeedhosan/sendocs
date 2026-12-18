<?php

declare(strict_types=1);

namespace Database\Factories;

use App\Billing\Plan;
use App\Models\Subscription;
use App\Models\User;
use Illuminate\Database\Eloquent\Factories\Factory;
use Illuminate\Support\Str;
use Stripe\Subscription as StripeSubscription;

/**
 * An active Pro subscription unless a state says otherwise.
 *
 * @extends Factory<Subscription>
 */
class SubscriptionFactory extends Factory
{
    protected $model = Subscription::class;

    /** @return array<string, mixed> */
    public function definition(): array
    {
        $start = now()->startOfSecond()->subDays(3);

        return [
            'user_id'              => User::factory(),
            'type'                 => Subscription::DEFAULT,
            'stripe_id'            => 'sub_'.Str::random(14),
            'stripe_status'        => StripeSubscription::STATUS_ACTIVE,
            'stripe_price'         => self::priceIdFor(Plan::Pro),
            'quantity'             => 1,
            'requests_used'        => 0,
            'current_period_start' => $start,
            'current_period_end'   => $start->copy()->addMonth(),
        ];
    }

    /**
     * Cashier swaps prices through the subscription's items, so every
     * subscription gets the single item Stripe would report.
     */
    public function configure(): static
    {
        return $this->afterCreating(function (Subscription $subscription): void {
            $subscription->items()->create([
                'stripe_id'      => 'si_'.Str::random(14),
                'stripe_product' => 'prod_sendocs',
                'stripe_price'   => $subscription->stripe_price,
                'quantity'       => 1,
            ]);
        });
    }

    public function plan(Plan $plan): static
    {
        return $this->state(['stripe_price' => self::priceIdFor($plan)]);
    }

    public function pastDue(): static
    {
        return $this->state(['stripe_status' => StripeSubscription::STATUS_PAST_DUE]);
    }

    /** Cancelled at period end; paid access continues until then. */
    public function canceling(): static
    {
        return $this->state(fn (array $attributes): array => ['ends_at' => $attributes['current_period_end']]);
    }

    public function ended(): static
    {
        return $this->state([
            'stripe_status' => StripeSubscription::STATUS_CANCELED,
            'ends_at'       => now()->subDay(),
        ]);
    }

    /**
     * The Stripe price ids the test fake returns from its catalog.
     */
    private static function priceIdFor(Plan $plan): string
    {
        return match ($plan) {
            Plan::Pro  => 'price_pro',
            Plan::Max  => 'price_max',
            Plan::Free => 'price_free',
        };
    }
}
