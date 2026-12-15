<?php

declare(strict_types=1);

use App\Auth\Services\CsrfTokenService;
use App\Auth\Services\SessionService;
use App\Billing\Contracts\BillingProvider;
use App\Billing\Data\ProviderSubscription;
use App\Billing\Plan;
use App\Billing\SubscriptionStatus;
use App\Models\User;
use Carbon\CarbonImmutable;
use Illuminate\Testing\TestResponse;
use Tests\Support\FakeBillingProvider;

beforeEach(function (): void {
    $this->provider = new FakeBillingProvider();
    app()->instance(BillingProvider::class, $this->provider);

    $start = CarbonImmutable::parse('2027-01-01T00:00:00Z');

    $this->provider->subscriptions['sub_1'] = new ProviderSubscription(
        id: 'sub_1',
        customerId: 'cus_1',
        status: ProviderSubscription::STATUS_ACTIVE,
        plan: Plan::Max,
        currentPeriodStart: $start,
        currentPeriodEnd: $start->addMonth(),
        cancelAtPeriodEnd: false,
        userId: null,
    );

    $this->owner = User::factory()->create();
    $this->owner->forceFill(['plan' => User::PLAN_MAX])->save();
    $this->owner->subscription->forceFill([
        'provider'                 => 'stripe',
        'provider_customer_id'     => 'cus_1',
        'provider_subscription_id' => 'sub_1',
        'status'                   => SubscriptionStatus::Active,
        'current_period_start'     => $start,
        'current_period_end'       => $start->addMonth(),
        'requests_used'            => 6,
    ])->save();
});

function subscriptionActionAs(User $owner, string $action): TestResponse
{
    $session = app(SessionService::class)->issue($owner);
    test()->withCredentials();
    useDevice(queuedSessionToken());

    return test()->postJson("/api/v1/billing/subscription/{$action}", [], [
        'X-CSRF-Token' => app(CsrfTokenService::class)->derive($session->getKey()),
    ]);
}

test('cancels at period end, keeping paid access and usage', function (): void {
    subscriptionActionAs($this->owner, 'cancel')->assertNoContent();

    $subscription = $this->owner->subscription()->sole();

    expect($this->provider->cancelAtPeriodEndCalls)->toBe([['sub_1', true]])
        ->and($subscription->status)->toBe(SubscriptionStatus::Canceling)
        ->and($subscription->cancel_at_period_end)->toBeTrue()
        ->and($subscription->requests_used)->toBe(6)
        ->and($this->owner->fresh()->effectivePlan())->toBe(Plan::Max);
});

test('resumes a scheduled cancellation', function (): void {
    subscriptionActionAs($this->owner, 'cancel')->assertNoContent();
    subscriptionActionAs($this->owner, 'resume')->assertNoContent();

    $subscription = $this->owner->subscription()->sole();

    expect($this->provider->cancelAtPeriodEndCalls)->toBe([['sub_1', true], ['sub_1', false]])
        ->and($subscription->status)->toBe(SubscriptionStatus::Active)
        ->and($subscription->cancel_at_period_end)->toBeFalse();
});

test('repeating a cancel or resume does not call the provider again', function (): void {
    subscriptionActionAs($this->owner, 'resume')->assertNoContent();
    subscriptionActionAs($this->owner, 'cancel')->assertNoContent();
    subscriptionActionAs($this->owner, 'cancel')->assertNoContent();

    expect($this->provider->cancelAtPeriodEndCalls)->toBe([['sub_1', true]]);
});

test('refuses an owner without a paid subscription', function (string $action): void {
    $owner = User::factory()->create();

    subscriptionActionAs($owner, $action)
        ->assertStatus(409)
        ->assertJsonPath('error.code', 'no_subscription');

    expect($this->provider->cancelAtPeriodEndCalls)->toBe([]);
})->with(['cancel', 'resume']);

test('refuses while billing is not configured', function (): void {
    $this->provider->available = false;

    subscriptionActionAs($this->owner, 'cancel')
        ->assertStatus(503)
        ->assertJsonPath('error.code', 'billing_unavailable');
});

test('requires a session and a CSRF token', function (): void {
    $this->postJson('/api/v1/billing/subscription/cancel')->assertUnauthorized();

    app(SessionService::class)->issue($this->owner);
    $this->withCredentials();
    useDevice(queuedSessionToken());

    $this->postJson('/api/v1/billing/subscription/cancel')
        ->assertForbidden()
        ->assertJsonPath('error.code', 'csrf_failed');
});
