<?php

declare(strict_types=1);

namespace App\Models;

use Illuminate\Database\Eloquent\Concerns\HasUuids;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Support\Carbon;

/**
 * A verified provider event, recorded once per provider event ID. Only the
 * identifiers are kept; handlers read current state back from the provider.
 *
 * @property string $provider
 * @property string $provider_event_id
 * @property string $event_type
 * @property string $status
 * @property int $attempt_count
 * @property Carbon|null $last_attempt_at
 * @property Carbon|null $next_retry_at
 * @property Carbon|null $processed_at
 * @property string|null $last_error
 */
class BillingWebhookEvent extends Model
{
    use HasUuids;

    public const STATUS_PENDING = 'pending';

    public const STATUS_PROCESSING = 'processing';

    public const STATUS_PROCESSED = 'processed';

    public const STATUS_FAILED = 'failed';

    /** @return array<string, string> */
    protected function casts(): array
    {
        return [
            'attempt_count'   => 'integer',
            'last_attempt_at' => 'datetime',
            'next_retry_at'   => 'datetime',
            'processed_at'    => 'datetime',
        ];
    }
}
