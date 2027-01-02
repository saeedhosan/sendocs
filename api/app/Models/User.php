<?php

declare(strict_types=1);

namespace App\Models;

// use Illuminate\Contracts\Auth\MustVerifyEmail;

use App\Billing\Plan;
use Illuminate\Database\Eloquent\Attributes\Fillable;
use Illuminate\Database\Eloquent\Attributes\Hidden;
use Illuminate\Database\Eloquent\Concerns\HasUuids;
use Illuminate\Database\Eloquent\Factories\HasFactory;
use Illuminate\Database\Eloquent\Relations\HasOne;
use Illuminate\Foundation\Auth\User as Authenticatable;
use Illuminate\Notifications\Notifiable;
use Laravel\Cashier\Billable;
use Laravel\Passport\Contracts\OAuthenticatable;
use Laravel\Passport\HasApiTokens;

#[Fillable(['name', 'email', 'password', 'provider'])]
#[Hidden(['password', 'remember_token', 'free_requests_used', 'stripe_id', 'pm_type', 'pm_last_four', 'trial_ends_at'])]
/**
 * @property int $free_requests_used
 * @property string|null $stripe_id
 */
class User extends Authenticatable implements OAuthenticatable
{
    use Billable;
    use HasApiTokens;
    use HasFactory;
    use HasUuids;
    use Notifiable;

    /** @var array<string, mixed> */
    protected $attributes = [
        'free_requests_used' => 0,
    ];

    /**
     * The Google account this owner can sign in with, if any.
     *
     * @return HasOne<AuthIdentity, $this>
     */
    public function googleIdentity(): HasOne
    {
        return $this->hasOne(AuthIdentity::class)->where('provider', AuthIdentity::PROVIDER_GOOGLE);
    }

    /**
     * The owner's plan subscription, if one has ever been started.
     */
    public function planSubscription(): ?Subscription
    {
        $subscription = $this->subscription(Subscription::DEFAULT);

        return $subscription instanceof Subscription ? $subscription : null;
    }

    /**
     * The plan whose limits apply now: the paid plan of a valid subscription,
     * otherwise Free.
     */
    public function effectivePlan(): Plan
    {
        $subscription = $this->planSubscription();

        if (! $subscription instanceof Subscription || ! $subscription->valid()) {
            return Plan::Free;
        }

        return $subscription->plan() ?? Plan::Free;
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
