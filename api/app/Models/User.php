<?php

declare(strict_types=1);

namespace App\Models;

// use Illuminate\Contracts\Auth\MustVerifyEmail;

use App\Billing\Plan;
use App\Billing\SubscriptionStatus;
use Illuminate\Database\Eloquent\Attributes\Fillable;
use Illuminate\Database\Eloquent\Attributes\Hidden;
use Illuminate\Database\Eloquent\Concerns\HasUuids;
use Illuminate\Database\Eloquent\Factories\HasFactory;
use Illuminate\Database\Eloquent\Relations\HasOne;
use Illuminate\Foundation\Auth\User as Authenticatable;
use Illuminate\Notifications\Notifiable;

#[Fillable(['name', 'email', 'password', 'provider'])]
#[Hidden(['password', 'remember_token', 'plan', 'free_requests_used'])]
/**
 * @property string $plan
 * @property int $free_requests_used
 * @property-read Subscription|null $subscription
 */
class User extends Authenticatable
{
    use HasFactory;
    use HasUuids;
    use Notifiable;

    public const PLAN_FREE = 'free';

    public const PLAN_PRO = 'pro';

    public const PLAN_MAX = 'max';

    /** @var array<string, mixed> */
    protected $attributes = [
        'plan'               => self::PLAN_FREE,
        'free_requests_used' => 0,
    ];

    /** @return HasOne<Subscription, $this> */
    public function subscription(): HasOne
    {
        return $this->hasOne(Subscription::class);
    }

    /**
     * The plan whose limits apply now. A disputed subscription keeps its paid
     * plan identifier but receives Free entitlements until it is resolved.
     */
    public function effectivePlan(): Plan
    {
        $plan = Plan::from($this->plan);

        $subscription = $this->subscription;

        // A dispute, or a failed renewal past its grace period, suspends paid access.
        if ($plan->isPaid() && $subscription instanceof Subscription
                            && ($subscription->status === SubscriptionStatus::Disputed || $subscription->paymentGraceExpired())) {
            return Plan::Free;
        }

        return $plan;
    }

    protected static function booted(): void
    {
        // Every user keeps exactly one current subscription-state record.
        static::created(static function (User $user): void {
            $user->subscription()->create(['status' => SubscriptionStatus::Free]);
        });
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
        ];
    }
}
