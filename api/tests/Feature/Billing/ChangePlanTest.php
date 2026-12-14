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
        'requests_used'            => 20,
    ])->save();
});

function changePlanAs(User $owner, array $payload): TestResponse
{
    $session = app(SessionService::class)->issue($owner);
    test()->withCredentials();
    useDevice(queuedSessionToken());

    return test()->postJson('/api/v1/billing/subscription/plan', $payload, [
        'X-CSRF-Token' => app(CsrfTokenService::class)->derive($session->getKey()),
    ]);
}

test('an upgrade applies at once and keeps this period usage', function (): void {
    changePlanAs($this->owner, ['plan' => 'max'])->assertNoContent();

    expect($this->provider->planChanges)->toBe([['sub_1', Plan::Max]])
        ->and($this->owner->fresh()->plan)->toBe(User::PLAN_MAX)
        ->and($this->owner->subscription()->sole()->requests_used)->toBe(20);
});

test('a declined upgrade payment leaves the plan unchanged', function (): void {
    $this->provider->declineUpgrades = true;

    changePlanAs($this->owner, ['plan' => 'max'])
        ->assertStatus(402)
        ->assertJsonPath('error.code', 'payment_failed');

    expect($this->owner->fresh()->plan)->toBe(User::PLAN_PRO);
});

test('a downgrade keeps the current plan until renewal', function (): void {
    $this->owner->forceFill(['plan' => User::PLAN_MAX])->save();
    $this->provider->subscriptions['sub_1'] = new ProviderSubscription(...[
        ...get_object_vars($this->provider->subscriptions['sub_1']),
        'plan' => Plan::Max,
    ]);

    changePlanAs($this->owner, ['plan' => 'pro'])->assertNoContent();

    expect($this->provider->planChanges)->toBe([['sub_1', Plan::Pro]])
        ->and($this->owner->fresh()->plan)->toBe(User::PLAN_MAX);
});

test('refuses a subscription that is not active', function (SubscriptionStatus $status): void {
    $this->owner->subscription->forceFill(['status' => $status])->save();

    changePlanAs($this->owner, ['plan' => 'max'])
        ->assertStatus(409)
        ->assertJsonPath('error.code', 'subscription_not_active');

    expect($this->provider->planChanges)->toBe([]);
})->with([SubscriptionStatus::PastDue, SubscriptionStatus::Canceling, SubscriptionStatus::Disputed]);

test('refuses an owner without a paid subscription', function (): void {
    changePlanAs(User::factory()->create(), ['plan' => 'max'])
        ->assertStatus(409)
        ->assertJsonPath('error.code', 'no_subscription');
});

test('refuses while the plan price is not configured', function (): void {
    $this->provider->available = false;

    changePlanAs($this->owner, ['plan' => 'max'])
        ->assertStatus(503)
        ->assertJsonPath('error.code', 'billing_unavailable');
});

test('accepts only paid plans', function (array $payload): void {
    changePlanAs($this->owner, $payload)->assertUnprocessable();
})->with([[['plan' => 'free']], [['plan' => 'gold']], [[]]]);
