<?php

declare(strict_types=1);

namespace App\Models;

use Illuminate\Database\Eloquent\Attributes\Fillable;
use Illuminate\Database\Eloquent\Builder;
use Illuminate\Database\Eloquent\Concerns\HasUuids;
use Illuminate\Database\Eloquent\MassPrunable;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Support\Carbon;

/**
 * History of an account its owner deleted, kept so that signing up
 * again continues the Free request count. It cannot restore the account.
 *
 * @property string $id The old user id.
 * @property string $name
 * @property string $email
 * @property int $free_requests_used
 * @property Carbon $deleted_at
 */
#[Fillable(['id', 'name', 'email', 'free_requests_used', 'deleted_at'])]
class DeletedAccount extends Model
{
    use HasUuids;
    use MassPrunable;

    public const RETENTION_MONTHS = 12;

    public $timestamps = false;

    /**
     * The Free requests this address used before its account was deleted.
     */
    public static function freeRequestsUsed(string $email): int
    {
        return (int) self::query()->where('email', $email)->max('free_requests_used');
    }

    /** @return Builder<static> */
    public function prunable(): Builder
    {
        return static::query()->where('deleted_at', '<=', now()->subMonths(self::RETENTION_MONTHS));
    }

    protected function casts(): array
    {
        return ['deleted_at' => 'datetime'];
    }
}
