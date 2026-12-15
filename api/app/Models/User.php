<?php

declare(strict_types=1);

namespace App\Models;

// use Illuminate\Contracts\Auth\MustVerifyEmail;

use App\Billing\Plan;
use Illuminate\Database\Eloquent\Attributes\Fillable;
use Illuminate\Database\Eloquent\Attributes\Hidden;
use Illuminate\Database\Eloquent\Concerns\HasUuids;
use Illuminate\Database\Eloquent\Factories\HasFactory;
use Illuminate\Foundation\Auth\User as Authenticatable;
use Illuminate\Notifications\Notifiable;
use Laravel\Cashier\Billable;

#[Fillable(['name', 'email', 'password', 'provider'])]
#[Hidden(['password', 'remember_token', 'free_requests_used', 'stripe_id', 'pm_type', 'pm_last_four', 'trial_ends_at'])]
/**
 * @property int $free_requests_used
 * @property string|null $stripe_id
 */
class User extends Authenticatable
{
    use Billable;
    use HasFactory;
    use HasUuids;
    use Notifiable;

    /** @var array<string, mixed> */
    protected $attributes = [
        'free_requests_used' => 0,
    ];

    /**
     * The owner's plan subscription, if one has ever been started.
     */
    public function planSubscription(): ?Subscription
    {
        $subscription = $this->subscription(Subscription::DEFAULT);

        return $subscription instanceof Subscription ? $subscription : null;
    }

    /**
     * The paid plan the owner is subscribed to, or Free when no paid
     * subscription is valid. A dispute does not change this; see effectivePlan().
     */
    public function subscribedPlan(): Plan
    {
        $subscription = $this->planSubscription();

        if (! $subscription instanceof Subscription || ! $subscription->valid()) {
            return Plan::Free;
        }

        return $subscription->plan() ?? Plan::Free;
    }

    /**
     * The plan whose limits apply now. An open payment dispute keeps the paid
     * subscription but receives Free entitlements until it is resolved.
     */
    public function effectivePlan(): Plan
    {
        $plan = $this->subscribedPlan();

        if ($plan->isPaid() && $this->planSubscription()?->isDisputed() === true) {
            return Plan::Free;
        }

        return $plan;
    }

    /**
     * Get the attributes that should be cast.
     *
     * @return array<string, string>
     */
    protected function casts(): array
    {
        return [
            'email_verified_at'  => 'datetime',
            'password'           => 'hashed',
            'free_requests_used' => 'integer',
            'trial_ends_at'      => 'datetime',
        ];
    }
}
