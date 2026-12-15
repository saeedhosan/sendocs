<?php

declare(strict_types=1);

use App\Billing\Contracts\BillingProvider;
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

    $this->owner = User::factory()->create();
    $this->owner->subscription->forceFill([
        'provider'             => 'stripe',
        'provider_customer_id' => 'cus_1',
    ])->save();

    $this->periodStart = CarbonImmutable::parse('2027-01-01T00:00:00Z');
});

function remoteSubscription(array $overrides = []): ProviderSubscription
{
    $start = test()->periodStart;

    return new ProviderSubscription(...[
        'id'                 => 'sub_1',
        'customerId'         => 'cus_1',
        'status'             => ProviderSubscription::STATUS_ACTIVE,
        'plan'               => Plan::Pro,
        'currentPeriodStart' => $start,
        'currentPeriodEnd'   => $start->addMonth(),
        'cancelAtPeriodEnd'  => false,
        'userId'             => null,
        ...$overrides,
    ]);
}

/**
 * Deliver one provider event about the given subscription state.
 */
function deliverSubscriptionEvent(ProviderSubscription $remote, string $type = 'customer.subscription.updated'): BillingWebhookEvent
{
    $eventId                                       = 'evt_'.Str::random(10);
    test()->provider->eventSubscriptions[$eventId] = $remote->id;
    test()->provider->subscriptions[$remote->id]   = $remote;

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

test('a completed checkout applies the paid plan and billing period', function (): void {
    $event = deliverSubscriptionEvent(remoteSubscription(['plan' => Plan::Max]), 'checkout.session.completed');

    $subscription = $this->owner->subscription()->sole();

    expect($event->status)->toBe(BillingWebhookEvent::STATUS_PROCESSED)
        ->and($this->owner->fresh()->plan)->toBe(User::PLAN_MAX)
        ->and($subscription->status)->toBe(SubscriptionStatus::Active)
        ->and($subscription->provider_subscription_id)->toBe('sub_1')
        ->and($subscription->current_period_start->equalTo($this->periodStart))->toBeTrue()
        ->and($subscription->current_period_end->equalTo($this->periodStart->addMonth()))->toBeTrue()
        ->and($subscription->requests_used)->toBe(0);
});

test('finds the owner from subscription metadata when the customer is unknown', function (): void {
    $this->owner->subscription->forceFill(['provider' => null, 'provider_customer_id' => null])->save();

    deliverSubscriptionEvent(remoteSubscription(['customerId' => 'cus_new', 'userId' => $this->owner->getKey()]));

    expect($this->owner->fresh()->plan)->toBe(User::PLAN_PRO)
        ->and($this->owner->subscription()->sole()->provider_customer_id)->toBe('cus_new');
});

test('a renewal resets paid usage and an upgrade keeps it', function (): void {
    deliverSubscriptionEvent(remoteSubscription());
    $this->owner->subscription->forceFill(['requests_used' => 7])->save();

    // Upgrade inside the same period: new plan at once, usage carried over.
    deliverSubscriptionEvent(remoteSubscription(['plan' => Plan::Max]));

    expect($this->owner->fresh()->plan)->toBe(User::PLAN_MAX)
        ->and($this->owner->subscription()->sole()->requests_used)->toBe(7);

    // Renewal starts a new period: usage resets, nothing rolls over.
    deliverSubscriptionEvent(remoteSubscription([
        'plan'               => Plan::Max,
        'currentPeriodStart' => $this->periodStart->addMonth(),
        'currentPeriodEnd'   => $this->periodStart->addMonths(2),
    ]), 'invoice.paid');

    expect($this->owner->subscription()->sole()->requests_used)->toBe(0);
});

test('maps past due and scheduled cancellation', function (): void {
    deliverSubscriptionEvent(remoteSubscription(['status' => ProviderSubscription::STATUS_PAST_DUE]), 'invoice.payment_failed');

    expect($this->owner->subscription()->sole()->status)->toBe(SubscriptionStatus::PastDue)
        ->and($this->owner->fresh()->plan)->toBe(User::PLAN_PRO);

    deliverSubscriptionEvent(remoteSubscription(['cancelAtPeriodEnd' => true]));

    expect($this->owner->subscription()->sole()->status)->toBe(SubscriptionStatus::Canceling)
        ->and($this->owner->subscription()->sole()->cancel_at_period_end)->toBeTrue();

    deliverSubscriptionEvent(remoteSubscription());

    expect($this->owner->subscription()->sole()->status)->toBe(SubscriptionStatus::Active);
});

test('an ended subscription moves the owner to Free and keeps the customer', function (): void {
    deliverSubscriptionEvent(remoteSubscription());
    $this->owner->subscription->forceFill(['requests_used' => 3])->save();

    deliverSubscriptionEvent(remoteSubscription(['status' => ProviderSubscription::STATUS_ENDED]), 'customer.subscription.deleted');

    $subscription = $this->owner->subscription()->sole();

    expect($this->owner->fresh()->plan)->toBe(User::PLAN_FREE)
        ->and($subscription->status)->toBe(SubscriptionStatus::Free)
        ->and($subscription->provider_subscription_id)->toBeNull()
        ->and($subscription->provider_customer_id)->toBe('cus_1')
        ->and($subscription->current_period_end)->toBeNull()
        ->and($subscription->requests_used)->toBe(0);
});

test('an older subscription ending does not end the current one', function (): void {
    deliverSubscriptionEvent(remoteSubscription(['id' => 'sub_new']));

    deliverSubscriptionEvent(remoteSubscription(['id' => 'sub_old', 'status' => ProviderSubscription::STATUS_ENDED]));

    expect($this->owner->fresh()->plan)->toBe(User::PLAN_PRO)
        ->and($this->owner->subscription()->sole()->provider_subscription_id)->toBe('sub_new');
});

test('an unpaid checkout grants nothing', function (): void {
    deliverSubscriptionEvent(remoteSubscription(['status' => ProviderSubscription::STATUS_PENDING]), 'checkout.session.completed');

    expect($this->owner->fresh()->plan)->toBe(User::PLAN_FREE)
        ->and($this->owner->subscription()->sole()->status)->toBe(SubscriptionStatus::Free);
});

test('a disputed subscription stays suspended through subscription updates', function (): void {
    deliverSubscriptionEvent(remoteSubscription());
    $this->owner->subscription->forceFill(['status' => SubscriptionStatus::Disputed])->save();

    deliverSubscriptionEvent(remoteSubscription());

    expect($this->owner->subscription()->sole()->status)->toBe(SubscriptionStatus::Disputed)
        ->and($this->owner->fresh()->effectivePlan())->toBe(Plan::Free);
});

test('an unknown price leaves the event failed for retry', function (): void {
    $event = deliverSubscriptionEvent(remoteSubscription(['plan' => null]));

    expect($event->status)->toBe(BillingWebhookEvent::STATUS_FAILED)
        ->and($event->last_error)->toContain('matches no plan')
        ->and($this->owner->fresh()->plan)->toBe(User::PLAN_FREE);
});

test('an event about no subscription, or for no known owner, changes nothing', function (): void {
    $event = new BillingWebhookEvent();
    $event->forceFill([
        'id'                => (string) Str::uuid7(),
        'provider'          => 'stripe',
        'provider_event_id' => 'evt_unrelated',
        'event_type'        => 'customer.created',
        'status'            => BillingWebhookEvent::STATUS_PENDING,
        'next_retry_at'     => now(),
    ])->save();

    expect(app(WebhookProcessor::class)->process($event->getKey()))->toBeTrue();

    $orphan = deliverSubscriptionEvent(remoteSubscription(['id' => 'sub_x', 'customerId' => 'cus_x']));

    expect($orphan->status)->toBe(BillingWebhookEvent::STATUS_PROCESSED)
        ->and($this->owner->fresh()->plan)->toBe(User::PLAN_FREE);
});

test('a failed renewal starts one grace period and tracks retries', function (): void {
    deliverSubscriptionEvent(remoteSubscription());

    $this->travelTo(CarbonImmutable::parse('2027-02-01T10:00:00Z'));
    deliverSubscriptionEvent(remoteSubscription(['status' => ProviderSubscription::STATUS_PAST_DUE, 'failedPaymentAttempts' => 1]), 'invoice.payment_failed');

    $subscription = $this->owner->subscription()->sole();

    expect($subscription->status)->toBe(SubscriptionStatus::PastDue)
        ->and($subscription->retry_count)->toBe(0)
        ->and($subscription->grace_period_ends_at->toIso8601ZuluString())->toBe('2027-02-04T10:00:00Z')
        ->and($this->owner->fresh()->effectivePlan())->toBe(Plan::Pro);

    // A later retry keeps the original grace period.
    $this->travelTo(CarbonImmutable::parse('2027-02-02T10:00:00Z'));
    deliverSubscriptionEvent(remoteSubscription(['status' => ProviderSubscription::STATUS_PAST_DUE, 'failedPaymentAttempts' => 2]), 'invoice.payment_failed');

    $subscription = $this->owner->subscription()->sole();

    expect($subscription->retry_count)->toBe(1)
        ->and($subscription->grace_period_ends_at->toIso8601ZuluString())->toBe('2027-02-04T10:00:00Z');

    // The grace period runs out: paid entitlements stop, the plan ID is kept.
    $this->travelTo(CarbonImmutable::parse('2027-02-04T10:00:01Z'));

    expect($this->owner->fresh()->effectivePlan())->toBe(Plan::Free)
        ->and($this->owner->fresh()->plan)->toBe(User::PLAN_PRO);

    // A late successful payment restores access and clears the failure state.
    deliverSubscriptionEvent(remoteSubscription(), 'invoice.paid');

    $subscription = $this->owner->subscription()->sole();

    expect($subscription->status)->toBe(SubscriptionStatus::Active)
        ->and($subscription->retry_count)->toBe(0)
        ->and($subscription->grace_period_ends_at)->toBeNull()
        ->and($this->owner->fresh()->effectivePlan())->toBe(Plan::Pro);
});
