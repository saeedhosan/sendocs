<?php

declare(strict_types=1);

namespace App\Models;

use App\Billing\SubscriptionStatus;
use Database\Factories\SubscriptionFactory;
use Illuminate\Database\Eloquent\Attributes\Fillable;
use Illuminate\Database\Eloquent\Concerns\HasUuids;
use Illuminate\Database\Eloquent\Factories\HasFactory;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;
use Illuminate\Support\Carbon;

/**
 * The single current subscription-state record kept for every user.
 *
 * @property string $user_id
 * @property string|null $provider
 * @property string|null $provider_customer_id
 * @property string|null $provider_subscription_id
 * @property SubscriptionStatus $status
 * @property int $requests_used
 * @property Carbon|null $current_period_start
 * @property Carbon|null $current_period_end
 * @property bool $cancel_at_period_end
 * @property int $retry_count
 * @property Carbon|null $grace_period_ends_at
 */
#[Fillable(['user_id', 'status'])]
class Subscription extends Model
{
    /** @use HasFactory<SubscriptionFactory> */
    use HasFactory;

    use HasUuids;

    /** Days of paid access kept after a renewal payment first fails. */
    public const int GRACE_PERIOD_DAYS = 3;

    /** Failed renewal retries after which paid access ends. */
    public const int MAX_PAYMENT_RETRIES = 3;

    /** @var array<string, mixed> */
    protected $attributes = [
        'status'               => 'free',
        'requests_used'        => 0,
        'cancel_at_period_end' => false,
        'retry_count'          => 0,
    ];

    /**
     * Whether a failed renewal has used up its grace period or its retries,
     * so paid entitlements no longer apply.
     */
    public function paymentGraceExpired(): bool
    {
        return $this->status === SubscriptionStatus::PastDue
            && ($this->retry_count >= self::MAX_PAYMENT_RETRIES
                || ($this->grace_period_ends_at !== null && $this->grace_period_ends_at->isPast()));
    }

    /** @return BelongsTo<User, $this> */
    public function user(): BelongsTo
    {
        return $this->belongsTo(User::class);
    }

    /** @return array<string, string> */
    protected function casts(): array
    {
        return [
            'status'               => SubscriptionStatus::class,
            'requests_used'        => 'integer',
            'current_period_start' => 'datetime',
            'current_period_end'   => 'datetime',
            'cancel_at_period_end' => 'boolean',
            'retry_count'          => 'integer',
            'grace_period_ends_at' => 'datetime',
        ];
    }
}
