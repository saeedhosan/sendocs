<?php

declare(strict_types=1);

namespace App\Models;

// use Illuminate\Contracts\Auth\MustVerifyEmail;

use Illuminate\Database\Eloquent\Attributes\Fillable;
use Illuminate\Database\Eloquent\Attributes\Hidden;
use Illuminate\Database\Eloquent\Concerns\HasUuids;
use Illuminate\Database\Eloquent\Factories\HasFactory;
use Illuminate\Foundation\Auth\User as Authenticatable;
use Illuminate\Notifications\Notifiable;

#[Fillable(['name', 'email', 'password', 'provider'])]
#[Hidden(['password', 'remember_token', 'plan', 'remaining_request_quota'])]
/**
 * @property string $plan
 * @property int $remaining_request_quota
 */
class User extends Authenticatable
{
    use HasFactory;
    use HasUuids;
    use Notifiable;

    public const PLAN_FREE = 'free';

    public const PLAN_PRO = 'pro';

    public const PLAN_MAX = 'max';

    public function isFreePlan(): bool
    {
        return ($this->plan ?? self::PLAN_FREE) === self::PLAN_FREE;
    }

    /**
     * Get the attributes that should be cast.
     *
     * @return array<string, string>
     */
    protected function casts(): array
    {
        return [
            'email_verified_at'       => 'datetime',
            'password'                => 'hashed',
            'remaining_request_quota' => 'integer',
        ];
    }
}
