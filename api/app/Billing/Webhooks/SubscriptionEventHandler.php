<?php

declare(strict_types=1);

namespace App\Billing\Webhooks;

use App\Billing\Actions\SyncProviderSubscription;
use App\Billing\Contracts\BillingProvider;
use App\Models\BillingWebhookEvent;

/**
 * Handles checkout, subscription, and invoice events by reading the
 * subscription back from the provider and applying its latest state.
 */
final readonly class SubscriptionEventHandler implements WebhookEventHandler
{
    public function __construct(
        private BillingProvider $provider,
        private SyncProviderSubscription $sync,
    ) {}

    public function handle(BillingWebhookEvent $event): void
    {
        if ($event->provider !== $this->provider->name()) {
            return;
        }

        $subscriptionId = $this->provider->subscriptionIdForEvent($event->provider_event_id);

        if ($subscriptionId === null) {
            return;
        }

        $this->sync->handle(
            $this->provider->name(),
            $this->provider->retrieveSubscription($subscriptionId),
        );
    }
}
