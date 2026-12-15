<?php

declare(strict_types=1);

use App\Billing\Plan;
use App\Models\Subscription;
use App\Models\User;
use Illuminate\Testing\TestResponse;

beforeEach(function (): void {
    $this->owner = User::factory()->create();
    $this->owner->forceFill(['stripe_id' => 'cus_1'])->save();
    $this->subscription = subscribe($this->owner, Plan::Pro, ['requests_used' => 20]);
});

function changePlanAs(User $owner, array $payload): TestResponse
{
    return postBillingAs($owner, '/api/v1/billing/subscription/plan', $payload);
}

test('an upgrade is invoiced at once and keeps this period usage', function (): void {
    fakeStripe()
        ->on('GET /v1/subscriptions/*', stripeObjectFor($this->subscription))
        ->on('POST /v1/subscriptions/*', stripeObjectFor($this->subscription, price: 'price_max'));

    changePlanAs($this->owner, ['plan' => 'max'])->assertNoContent();

    $update = fakeStripe()->sent('POST /v1/subscriptions/'.$this->subscription->stripe_id)[0];

    expect($update['proration_behavior'])->toBe('always_invoice')
        ->and($update['payment_behavior'])->toBe('error_if_incomplete')
        ->and($update['items'][0])->toMatchArray(['price' => 'price_max'])
        ->and($update['items'][1])->toMatchArray(['deleted' => 'true'])
        ->and($this->owner->fresh()->effectivePlan())->toBe(Plan::Max)
        ->and($this->subscription->fresh()->requests_used)->toBe(20);
});

test('a declined upgrade payment leaves the plan unchanged', function (): void {
    fakeStripe()
        ->on('GET /v1/subscriptions/*', stripeObjectFor($this->subscription))
        // Stripe refuses the update when the card is declined.
        ->on('POST /v1/subscriptions/*', ['error' => ['type' => 'card_error', 'code' => 'card_declined', 'message' => 'Your card was declined.']], 402);

    changePlanAs($this->owner, ['plan' => 'max'])
        ->assertStatus(402)
        ->assertJsonPath('error.code', 'payment_failed');

    expect($this->owner->fresh()->effectivePlan())->toBe(Plan::Pro);
});

test('a downgrade keeps the current plan until renewal', function (): void {
    $this->subscription->forceFill(['stripe_price' => 'price_max'])->save();
    $remote = stripeObjectFor($this->subscription);

    fakeStripe()
        ->on('GET /v1/subscriptions/*', $remote)
        ->on('POST /v1/subscription_schedules', ['id' => 'sub_sched_1', 'object' => 'subscription_schedule', 'phases' => [
            ['start_date' => 1_700_000_000, 'end_date' => 1_702_592_000],
        ]])
        ->on('POST /v1/subscription_schedules/sub_sched_1', ['id' => 'sub_sched_1', 'object' => 'subscription_schedule']);

    changePlanAs($this->owner, ['plan' => 'pro'])->assertNoContent();

    $phases = fakeStripe()->sent('POST /v1/subscription_schedules/sub_sched_1')[0];

    expect(fakeStripe()->sent('POST /v1/subscription_schedules')[0])->toBe(['from_subscription' => $this->subscription->stripe_id])
        ->and($phases['end_behavior'])->toBe('release')
        ->and($phases['proration_behavior'])->toBe('none')
        ->and($phases['phases'][0]['items'])->toBe([['price' => 'price_max', 'quantity' => 1]])
        ->and($phases['phases'][0]['end_date'])->toBe(1_702_592_000)
        ->and($phases['phases'][1]['items'])->toBe([['price' => 'price_pro', 'quantity' => 1]])
        ->and($phases['phases'][1]['duration'])->toBe(['interval' => 'month', 'interval_count' => 1])
        ->and(fakeStripe()->sent('POST /v1/subscriptions/*'))->toBe([])
        ->and($this->owner->fresh()->effectivePlan())->toBe(Plan::Max);
});

test('choosing the current plan withdraws a scheduled downgrade', function (): void {
    fakeStripe()
        ->on('GET /v1/subscriptions/*', stripeObjectFor($this->subscription, ['schedule' => 'sub_sched_1']))
        ->on('POST /v1/subscription_schedules/sub_sched_1/release', ['id' => 'sub_sched_1', 'object' => 'subscription_schedule']);

    changePlanAs($this->owner, ['plan' => 'pro'])->assertNoContent();

    expect(fakeStripe()->sent('POST /v1/subscription_schedules/sub_sched_1/release'))->toHaveCount(1)
        ->and(fakeStripe()->sent('POST /v1/subscriptions/*'))->toBe([]);
});

test('refuses a subscription that is not active', function (array $attributes): void {
    $this->subscription->forceFill($attributes)->save();

    changePlanAs($this->owner, ['plan' => 'max'])
        ->assertStatus(409)
        ->assertJsonPath('error.code', 'subscription_not_active');

    expect(fakeStripe()->wasCalled())->toBeFalse();
})->with([
    'past due'  => [['stripe_status' => 'past_due']],
    'canceling' => [['ends_at' => now()->addWeek()]],
    'disputed'  => [['disputed_at' => now()]],
]);

test('refuses an owner without a paid subscription', function (): void {
    changePlanAs(User::factory()->create(), ['plan' => 'max'])
        ->assertStatus(409)
        ->assertJsonPath('error.code', 'no_subscription');

    Subscription::query()->update(['stripe_status' => 'canceled', 'ends_at' => now()->subDay()]);

    changePlanAs($this->owner, ['plan' => 'max'])
        ->assertStatus(409)
        ->assertJsonPath('error.code', 'no_subscription');
});

test('refuses while the plan price is not configured', function (): void {
    config(['services.stripe.prices.max' => null]);

    changePlanAs($this->owner, ['plan' => 'max'])
        ->assertStatus(503)
        ->assertJsonPath('error.code', 'billing_unavailable');

    expect(fakeStripe()->wasCalled())->toBeFalse();
});

test('accepts only paid plans', function (array $payload): void {
    changePlanAs($this->owner, $payload)->assertUnprocessable();
})->with([[['plan' => 'free']], [['plan' => 'gold']], [[]]]);
