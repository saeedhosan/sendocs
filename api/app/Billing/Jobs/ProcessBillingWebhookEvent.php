<?php

declare(strict_types=1);

namespace App\Billing\Jobs;

use App\Billing\Webhooks\WebhookProcessor;
use Illuminate\Contracts\Queue\ShouldQueue;
use Illuminate\Foundation\Queue\Queueable;

/**
 * Processes a freshly recorded event right away. The scheduled sweep retries
 * anything this job misses or fails.
 */
final class ProcessBillingWebhookEvent implements ShouldQueue
{
    use Queueable;

    public int $tries = 1;

    public function __construct(
        public readonly string $eventId,
    ) {}

    public function handle(WebhookProcessor $processor): void
    {
        $processor->process($this->eventId);
    }
}
