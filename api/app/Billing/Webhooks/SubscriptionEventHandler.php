<?php

declare(strict_types=1);

namespace App\Billing\Webhooks;

use App\Billing\Actions\ApplyPaymentIssue;
use App\Billing\Actions\SyncProviderSubscription;
use App\Billing\Contracts\BillingProvider;
use App\Billing\Data\PaymentIssue;
use App\Models\BillingWebhookEvent;

/**
 * Handles checkout, subscription, invoice, dispute, and refund events by
 * reading the current state back from the provider and applying it.
 */
final readonly class SubscriptionEventHandler implements WebhookEventHandler
{
    public function __construct(
        private BillingProvider $provider,
        private SyncProviderSubscription $sync,
        private ApplyPaymentIssue $paymentIssues,
    ) {}

    public function handle(BillingWebhookEvent $event): void
    {
        if ($event->provider !== $this->provider->name()) {
            return;
        }

        if (str_starts_with($event->event_type, 'charge.')) {
            $issue = $this->provider->paymentIssueForEvent($event->provider_event_id);

            if ($issue instanceof PaymentIssue) {
                $this->paymentIssues->handle($issue);
            }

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
