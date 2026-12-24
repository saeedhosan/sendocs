<?php

declare(strict_types=1);

namespace App\Models;

use App\Billing\Plan;
use Database\Factories\SubscriptionFactory;
use Illuminate\Database\Eloquent\Factories\HasFactory;
use Illuminate\Support\Carbon;
use Laravel\Cashier\Subscription as CashierSubscription;

/**
 * A Cashier subscription plus the Sendocs columns it carries: the paid
 * request counter, the billing period it counts in, and the price and end date
 * the owner was last emailed about.
 *
 * @property int $id
 * @property string $user_id
 * @property string $type
 * @property string $stripe_id
 * @property string $stripe_status
 * @property string|null $stripe_price
 * @property Carbon|null $ends_at
 * @property int $requests_used
 * @property Carbon|null $current_period_start
 * @property Carbon|null $current_period_end
 * @property string|null $announced_price
 * @property Carbon|null $announced_ends_at
 */
class Subscription extends CashierSubscription
{
    /** @use HasFactory<SubscriptionFactory> */
    use HasFactory;

    /** The Cashier subscription type every owner's plan lives under. */
    public const string DEFAULT = 'default';

    /** @var array<string, mixed> */
    protected $attributes = [
        'requests_used' => 0,
    ];

    /**
     * The paid plan this subscription bills for, from its Stripe price.
     */
    public function plan(): ?Plan
    {
        return $this->stripe_price === null ? null : Plan::forStripePrice($this->stripe_price);
    }

    protected static function newFactory(): SubscriptionFactory
    {
        return SubscriptionFactory::new();
    }

    /** @return array<string, string> */
    protected function casts(): array
    {
        return [
            ...parent::casts(),
            'ends_at'              => 'datetime',
            'quantity'             => 'integer',
            'trial_ends_at'        => 'datetime',
            'requests_used'        => 'integer',
            'current_period_start' => 'datetime',
            'current_period_end'   => 'datetime',
            'announced_ends_at'    => 'datetime',
        ];
    }
}
