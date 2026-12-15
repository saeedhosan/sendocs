<?php

declare(strict_types=1);

namespace App\Billing\Webhooks;

use App\Models\BillingWebhookEvent;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;

final readonly class RecordWebhookEvent
{
    /**
     * Store a verified event as pending. Returns false when the provider sent
     * this event before, so a duplicate delivery is acknowledged and ignored.
     */
    public function handle(string $provider, string $eventId, string $eventType): bool
    {
        $now = now();

        return DB::table('billing_webhook_events')->insertOrIgnore([
            'id'                => (string) Str::uuid7(),
            'provider'          => $provider,
            'provider_event_id' => $eventId,
            'event_type'        => Str::limit($eventType, 100, ''),
            'status'            => BillingWebhookEvent::STATUS_PENDING,
            'next_retry_at'     => $now,
            'created_at'        => $now,
            'updated_at'        => $now,
        ]) === 1;
    }
}
