<?php

declare(strict_types=1);

use App\Billing\Contracts\BillingProvider;
use App\Billing\Data\PaymentIssue;
use App\Billing\Data\ProviderSubscription;
use App\Billing\Plan;
use App\Billing\SubscriptionStatus;
use App\Billing\Webhooks\WebhookProcessor;
use App\Models\BillingWebhookEvent;
use App\Models\User;
use Carbon\CarbonImmutable;
use Illuminate\Support\Str;
use Tests\Support\FakeBillingProvider;

beforeEach(function (): void {
    $this->provider = new FakeBillingProvider();
    app()->instance(BillingProvider::class, $this->provider);

    $start = CarbonImmutable::parse('2027-01-01T00:00:00Z');

    $this->provider->subscriptions['sub_1'] = new ProviderSubscription(
        id: 'sub_1',
        customerId: 'cus_1',
        status: ProviderSubscription::STATUS_ACTIVE,
        plan: Plan::Pro,
        currentPeriodStart: $start,
        currentPeriodEnd: $start->addMonth(),
        cancelAtPeriodEnd: false,
        userId: null,
    );

    $this->owner = User::factory()->create();
    $this->owner->forceFill(['plan' => User::PLAN_PRO])->save();
    $this->owner->subscription->forceFill([
        'provider'                 => 'stripe',
        'provider_customer_id'     => 'cus_1',
        'provider_subscription_id' => 'sub_1',
        'status'                   => SubscriptionStatus::Active,
        'current_period_start'     => $start,
        'current_period_end'       => $start->addMonth(),
        'requests_used'            => 4,
    ])->save();
});

function deliverPaymentIssue(string $kind, string $type, string $customerId = 'cus_1'): BillingWebhookEvent
{
    $eventId                                       = 'evt_'.Str::random(10);
    test()->provider->eventPaymentIssues[$eventId] = new PaymentIssue($customerId, $kind);

    $event = new BillingWebhookEvent();
    $event->forceFill([
        'id'                => (string) Str::uuid7(),
        'provider'          => 'stripe',
        'provider_event_id' => $eventId,
        'event_type'        => $type,
        'status'            => BillingWebhookEvent::STATUS_PENDING,
        'next_retry_at'     => now(),
    ])->save();

    app(WebhookProcessor::class)->process($event->getKey());

    return $event->fresh();
}

test('an open dispute suspends paid entitlements and keeps the plan', function (): void {
    $event = deliverPaymentIssue(PaymentIssue::DISPUTE_OPEN, 'charge.dispute.created');

    expect($event->status)->toBe(BillingWebhookEvent::STATUS_PROCESSED)
        ->and($this->owner->subscription()->sole()->status)->toBe(SubscriptionStatus::Disputed)
        ->and($this->owner->fresh()->plan)->toBe(User::PLAN_PRO)
        ->and($this->owner->fresh()->effectivePlan())->toBe(Plan::Free);
});

test('a won dispute restores the provider status and usage', function (): void {
    deliverPaymentIssue(PaymentIssue::DISPUTE_OPEN, 'charge.dispute.created');

    $this->provider->subscriptions['sub_1'] = new ProviderSubscription(...[
        ...get_object_vars($this->provider->subscriptions['sub_1']),
        'cancelAtPeriodEnd' => true,
    ]);

    deliverPaymentIssue(PaymentIssue::DISPUTE_WON, 'charge.dispute.closed');

    $subscription = $this->owner->subscription()->sole();

    expect($subscription->status)->toBe(SubscriptionStatus::Canceling)
        ->and($subscription->requests_used)->toBe(4)
        ->and($this->owner->fresh()->effectivePlan())->toBe(Plan::Pro)
        ->and($this->provider->cancelled)->toBe([]);
});

test('a won dispute does not change a subscription that was never suspended', function (): void {
    $this->owner->subscription->forceFill(['status' => SubscriptionStatus::PastDue])->save();

    deliverPaymentIssue(PaymentIssue::DISPUTE_WON, 'charge.dispute.closed');

    expect($this->owner->subscription()->sole()->status)->toBe(SubscriptionStatus::PastDue);
});

test('a lost dispute or full refund ends the subscription and moves the owner to Free', function (string $kind, string $type): void {
    deliverPaymentIssue($kind, $type);

    $subscription = $this->owner->subscription()->sole();

    expect($this->provider->cancelled)->toBe(['sub_1'])
        ->and($subscription->status)->toBe(SubscriptionStatus::Free)
        ->and($subscription->provider_subscription_id)->toBeNull()
        ->and($subscription->provider_customer_id)->toBe('cus_1')
        ->and($this->owner->fresh()->plan)->toBe(User::PLAN_FREE);

    // Redelivery finds nothing left to cancel.
    deliverPaymentIssue($kind, $type);

    expect($this->provider->cancelled)->toBe(['sub_1']);
})->with([
    'lost dispute' => [PaymentIssue::DISPUTE_LOST, 'charge.dispute.closed'],
    'full refund'  => [PaymentIssue::FULL_REFUND, 'charge.refunded'],
]);

test('an already ended subscription is not cancelled again', function (): void {
    $this->provider->subscriptions['sub_1'] = new ProviderSubscription(...[
        ...get_object_vars($this->provider->subscriptions['sub_1']),
        'status' => ProviderSubscription::STATUS_ENDED,
    ]);

    deliverPaymentIssue(PaymentIssue::FULL_REFUND, 'charge.refunded');

    expect($this->provider->cancelled)->toBe([])
        ->and($this->owner->fresh()->plan)->toBe(User::PLAN_FREE);
});

test('a dispute for an unknown customer, or on a Free owner, changes nothing', function (): void {
    expect(deliverPaymentIssue(PaymentIssue::DISPUTE_OPEN, 'charge.dispute.created', 'cus_other')->status)
        ->toBe(BillingWebhookEvent::STATUS_PROCESSED);

    $this->owner->subscription->forceFill(['status' => SubscriptionStatus::Free, 'provider_subscription_id' => null])->save();

    deliverPaymentIssue(PaymentIssue::DISPUTE_OPEN, 'charge.dispute.created');

    expect($this->owner->subscription()->sole()->status)->toBe(SubscriptionStatus::Free);
});
