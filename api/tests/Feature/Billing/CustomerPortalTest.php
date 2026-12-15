<?php

declare(strict_types=1);

use App\Billing\Plan;
use App\Models\User;
use Illuminate\Support\Facades\Exceptions;

beforeEach(function (): void {
    $this->owner = User::factory()->create();
    $this->owner->forceFill(['stripe_id' => 'cus_1'])->save();
    subscribe($this->owner, Plan::Pro);
});

test("returns a Stripe Customer Portal url for the owner's customer", function (): void {
    stubStripePortal();

    postBillingAs($this->owner, '/api/v1/billing/portal')
        ->assertOk()
        ->assertExactJson(['url' => 'https://billing.stripe.com/p/session/test_1']);

    expect(fakeStripe()->sent('POST /v1/billing_portal/sessions')[0])->toBe([
        'customer'   => 'cus_1',
        'return_url' => rtrim((string) config('app.url'), '/').'/account/billing',
    ]);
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
