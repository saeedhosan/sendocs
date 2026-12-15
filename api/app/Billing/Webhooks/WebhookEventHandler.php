<?php

declare(strict_types=1);

namespace App\Billing\Webhooks;

use App\Models\BillingWebhookEvent;

/**
 * Applies one recorded provider event. Throwing leaves the event failed and
 * scheduled for a retry, so a handler must be safe to run again.
 */
interface WebhookEventHandler
{
    public function handle(BillingWebhookEvent $event): void;
}
