<?php

declare(strict_types=1);

namespace App\Billing\Webhooks;

use App\Models\BillingWebhookEvent;
use Illuminate\Database\Eloquent\Builder;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Log;
use Illuminate\Support\Str;
use Throwable;

/**
 * Moves recorded events through pending → processing → processed or failed.
 */
final readonly class WebhookProcessor
{
    /** Failed attempts after which every further failure is logged as critical. */
    public const int ALERT_AFTER_ATTEMPTS = 5;

    /** A processing claim older than this is treated as an interrupted worker. */
    public const int STALE_AFTER_MINUTES = 10;

    public function __construct(
        private WebhookEventHandler $handler,
    ) {}

    /**
     * Process one event if it is due. Returns false when another worker holds
     * it, it is already processed, or its retry time has not come.
     */
    public function process(string $eventId): bool
    {
        $now = now();

        // Claim with a conditional update so two workers never run one event.
        $claimed = BillingWebhookEvent::query()
            ->whereKey($eventId)
            ->whereIn('status', [BillingWebhookEvent::STATUS_PENDING, BillingWebhookEvent::STATUS_FAILED])
            ->where(static fn (Builder $query): Builder => $query->whereNull('next_retry_at')->orWhere('next_retry_at', '<=', $now))
            ->update([
                'status'          => BillingWebhookEvent::STATUS_PROCESSING,
                'attempt_count'   => DB::raw('attempt_count + 1'),
                'last_attempt_at' => $now,
                'updated_at'      => $now,
            ]);

        if ($claimed === 0) {
            return false;
        }

        $event = BillingWebhookEvent::query()->findOrFail($eventId);

        try {
            // Handlers commit their own changes; the event is marked processed
            // only after they return.
            $this->handler->handle($event);
        } catch (Throwable $throwable) {
            $this->fail($event, $throwable);

            return false;
        }

        $event->forceFill([
            'status'        => BillingWebhookEvent::STATUS_PROCESSED,
            'processed_at'  => now(),
            'next_retry_at' => null,
            'last_error'    => null,
        ])->save();

        return true;
    }

    /**
     * Recover interrupted claims, then process every due event in a bounded
     * batch. Returns the number processed successfully.
     */
    public function processDue(int $limit = 100): int
    {
        BillingWebhookEvent::query()
            ->where('status', BillingWebhookEvent::STATUS_PROCESSING)
            ->where('last_attempt_at', '<', now()->subMinutes(self::STALE_AFTER_MINUTES))
            ->update([
                'status'        => BillingWebhookEvent::STATUS_FAILED,
                'next_retry_at' => now(),
                'last_error'    => 'Processing was interrupted; reclaimed for retry.',
                'updated_at'    => now(),
            ]);

        $ids = BillingWebhookEvent::query()
            ->whereIn('status', [BillingWebhookEvent::STATUS_PENDING, BillingWebhookEvent::STATUS_FAILED])
            ->where('next_retry_at', '<=', now())
            ->orderBy('next_retry_at')
            ->limit($limit)
            ->pluck('id');

        $processed = 0;

        foreach ($ids as $id) {
            if ($this->process((string) $id)) {
                $processed++;
            }
        }

        return $processed;
    }

    private function fail(BillingWebhookEvent $event, Throwable $exception): void
    {
        $attempts = $event->attempt_count;

        $event->forceFill([
            'status'        => BillingWebhookEvent::STATUS_FAILED,
            'next_retry_at' => now()->addSeconds(min(3600, 60 * (2 ** min($attempts - 1, 6)))),
            // Class and a short message only: never payloads or credentials.
            'last_error' => Str::limit($exception::class.': '.$exception->getMessage(), 500),
        ])->save();

        report($exception);

        if ($attempts >= self::ALERT_AFTER_ATTEMPTS) {
            Log::critical('Billing webhook event keeps failing.', [
                'billing_webhook_event_id' => $event->getKey(),
                'provider'                 => $event->provider,
                'provider_event_id'        => $event->provider_event_id,
                'event_type'               => $event->event_type,
                'attempts'                 => $attempts,
            ]);
        }
    }
}
