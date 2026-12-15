<?php

declare(strict_types=1);

namespace App\Billing\Webhooks;

use App\Models\BillingWebhookEvent;

/**
 * The handler used until event types have handlers of their own: every event
 * is acknowledged and changes nothing.
 */
final class IgnoreWebhookEvents implements WebhookEventHandler
{
    public function handle(BillingWebhookEvent $event): void {}
}
