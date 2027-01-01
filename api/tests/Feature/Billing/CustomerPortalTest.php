<?php

declare(strict_types=1);

use App\Billing\Plan;
use App\Models\User;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\Exceptions;
use Stripe\Exception\InvalidRequestException;

beforeEach(function (): void {
    $this->owner = User::factory()->create();
    $this->owner->forceFill(['stripe_id' => 'cus_1'])->save();
    subscribe($this->owner, Plan::Pro);
    Cache::put('stripe.catalog.price.pro', 'price_pro');
    Cache::put('stripe.catalog.price.max', 'price_max');
});

test("returns a Stripe Customer Portal url for the owner's customer", function (): void {
    stubStripePortal();

    postBillingAs($this->owner, '/api/v1/billing/portal')
        ->assertOk()
        ->assertExactJson(['url' => 'https://billing.stripe.com/p/session/test_1']);

    expect(fakeStripe()->sent('POST /v1/billing_portal/sessions')[0])->toBe([
        'customer'   => 'cus_1',
        'return_url' => config('app.web_url').'/account/billing',
    ]);
});

test('opens the portal on the confirmation of a plan switch', function (string $from, string $to): void {
    $this->owner->planSubscription()->forceFill(['stripe_price' => "price_{$from}"])->save();
    stubStripePortal();
    $subscription = $this->owner->planSubscription();

    postBillingAs($this->owner, '/api/v1/billing/portal', ['plan' => $to])
        ->assertOk()
        ->assertExactJson(['url' => 'https://billing.stripe.com/p/session/test_1']);

    $returnUrl = config('app.web_url').'/account/billing';

    expect(fakeStripe()->sent('POST /v1/billing_portal/sessions')[0])->toEqual([
        'customer'   => 'cus_1',
        'return_url' => $returnUrl,
        'flow_data'  => [
            'type'                        => 'subscription_update_confirm',
            'subscription_update_confirm' => [
                'subscription' => $subscription->stripe_id,
                'items'        => [[
                    'id'       => $subscription->items()->first()->stripe_id,
                    'price'    => "price_{$to}",
                    'quantity' => 1,
                ]],
            ],
            'after_completion' => ['type' => 'redirect', 'redirect' => ['return_url' => $returnUrl]],
        ],
    ]);
})->with([
    'upgrade'   => ['pro', 'max'],
    'downgrade' => ['max', 'pro'],
]);

test('opens the portal home when there is no plan switch to confirm', function (string $plan, array $attributes): void {
    $this->owner->planSubscription()->forceFill($attributes)->save();
    stubStripePortal();

    postBillingAs($this->owner, '/api/v1/billing/portal', ['plan' => $plan])->assertOk();

    expect(fakeStripe()->sent('POST /v1/billing_portal/sessions')[0])->not->toHaveKey('flow_data');
})->with([
    'the current plan' => ['pro', []],
    'canceling'        => ['max', ['ends_at' => '2099-01-01 00:00:00']],
    'ended'            => ['max', ['stripe_status' => 'canceled', 'ends_at' => '2020-01-01 00:00:00']],
]);

test('falls back to the portal home when Stripe refuses the plan switch', function (): void {
    Exceptions::fake();
    fakeStripe()->failOn('POST /v1/billing_portal/sessions');
    stubStripePortal();

    postBillingAs($this->owner, '/api/v1/billing/portal', ['plan' => 'max'])->assertOk();

    $sessions = fakeStripe()->sent('POST /v1/billing_portal/sessions');

    expect($sessions)->toHaveCount(2)
        ->and($sessions[1])->not->toHaveKey('flow_data');
    Exceptions::assertReported(InvalidRequestException::class);
});

test('refuses a switch to a plan that is not sold', function (): void {
    postBillingAs($this->owner, '/api/v1/billing/portal', ['plan' => 'free'])
        ->assertStatus(422)
        ->assertJsonPath('error.code', 'validation_failed');

    expect(fakeStripe()->wasCalled())->toBeFalse();
});

test('opening the portal changes nothing by itself', function (): void {
    stubStripePortal();

    postBillingAs($this->owner, '/api/v1/billing/portal')->assertOk();

    expect($this->owner->fresh()->effectivePlan())->toBe(Plan::Pro)
        ->and(fakeStripe()->sent('POST /v1/subscriptions/*'))->toBe([]);
});

test('refuses a portal URL that is not Stripe-hosted', function (string $url): void {
    Exceptions::fake();
    stubStripePortal($url);

    postBillingAs($this->owner, '/api/v1/billing/portal')
        ->assertStatus(502)
        ->assertJsonPath('error.code', 'billing_provider_error');

    Exceptions::assertReported(RuntimeException::class);
})->with([
    'plain http'   => 'http://billing.stripe.com/p/session/test_1',
    'other host'   => 'https://billing.stripe.com.evil.example/p/session/test_1',
    'checkout'     => 'https://checkout.stripe.com/c/pay/cs_test_1',
    'with a port'  => 'https://billing.stripe.com:8443/p/session/test_1',
    'with a login' => 'https://user:pass@billing.stripe.com/p/session/test_1',
]);

test('refuses an owner who has never paid', function (): void {
    postBillingAs(User::factory()->create(), '/api/v1/billing/portal')
        ->assertStatus(409)
        ->assertJsonPath('error.code', 'no_subscription');

    expect(fakeStripe()->wasCalled())->toBeFalse();
});

test('lets an owner whose subscription ended see invoices', function (): void {
    $this->owner->planSubscription()->forceFill(['stripe_status' => 'canceled', 'ends_at' => now()->subDay()])->save();
    stubStripePortal();

    postBillingAs($this->owner, '/api/v1/billing/portal')->assertOk();
});

test('returns 503 while Stripe is not configured', function (): void {
    config(['cashier.secret' => null]);

    postBillingAs($this->owner, '/api/v1/billing/portal')
        ->assertStatus(503)
        ->assertJsonPath('error.code', 'billing_unavailable');

    expect(fakeStripe()->wasCalled())->toBeFalse();
});
