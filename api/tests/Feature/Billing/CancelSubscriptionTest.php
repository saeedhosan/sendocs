<?php

declare(strict_types=1);

use App\Billing\Plan;
use App\Models\User;
use Illuminate\Testing\TestResponse;

beforeEach(function (): void {
    $this->owner = User::factory()->create();
    $this->owner->forceFill(['stripe_id' => 'cus_1'])->save();
    $this->subscription = subscribe($this->owner, Plan::Max, ['requests_used' => 6]);
    $this->periodEnd    = now()->addDays(20)->startOfSecond();

    fakeStripe()
        ->on('POST /v1/subscriptions/*', stripeObjectFor($this->subscription))
        ->on('GET /v1/subscription_items/*', ['id' => 'si_1', 'object' => 'subscription_item', 'current_period_end' => $this->periodEnd->getTimestamp()]);
});

function subscriptionActionAs(User $owner, string $action): TestResponse
{
    return postBillingAs($owner, "/api/v1/billing/subscription/{$action}");
}

test('cancels at period end, keeping paid access and usage', function (): void {
    subscriptionActionAs($this->owner, 'cancel')->assertNoContent();

    $subscription = $this->subscription->fresh();

    expect(fakeStripe()->sent('POST /v1/subscriptions/*')[0])->toMatchArray(['cancel_at_period_end' => 'true'])
        ->and($subscription->onGracePeriod())->toBeTrue()
        ->and($subscription->ends_at->equalTo($this->periodEnd))->toBeTrue()
        ->and($subscription->requests_used)->toBe(6)
        ->and($this->owner->fresh()->effectivePlan())->toBe(Plan::Max);
});

test('resumes a scheduled cancellation', function (): void {
    subscriptionActionAs($this->owner, 'cancel')->assertNoContent();
    subscriptionActionAs($this->owner, 'resume')->assertNoContent();

    expect(fakeStripe()->sent('POST /v1/subscriptions/*')[1])->toMatchArray(['cancel_at_period_end' => 'false'])
        ->and($this->subscription->fresh()->ends_at)->toBeNull();
});

test('repeating a cancel or resume does not call Stripe again', function (): void {
    subscriptionActionAs($this->owner, 'resume')->assertNoContent();
    subscriptionActionAs($this->owner, 'cancel')->assertNoContent();
    subscriptionActionAs($this->owner, 'cancel')->assertNoContent();

    expect(fakeStripe()->sent('POST /v1/subscriptions/*'))->toHaveCount(1);
});

test('refuses an owner without a paid subscription', function (string $action): void {
    subscriptionActionAs(User::factory()->create(), $action)
        ->assertStatus(409)
        ->assertJsonPath('error.code', 'no_subscription');

    expect(fakeStripe()->wasCalled())->toBeFalse();
})->with(['cancel', 'resume']);

test('refuses a subscription that has already ended', function (): void {
    $this->subscription->forceFill(['stripe_status' => 'canceled', 'ends_at' => now()->subDay()])->save();

    subscriptionActionAs($this->owner, 'resume')
        ->assertStatus(409)
        ->assertJsonPath('error.code', 'no_subscription');
});

test('refuses while billing is not configured', function (): void {
    config(['cashier.secret' => null]);

    subscriptionActionAs($this->owner, 'cancel')
        ->assertStatus(503)
        ->assertJsonPath('error.code', 'billing_unavailable');

    expect(fakeStripe()->wasCalled())->toBeFalse();
});
