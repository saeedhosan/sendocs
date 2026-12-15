<?php

declare(strict_types=1);

use App\Billing\Plan;
use App\Models\User;
use Illuminate\Support\Facades\Exceptions;

test('returns a Stripe-hosted Checkout url and stores the Stripe customer', function (): void {
    stubStripeCheckout();
    $owner = User::factory()->create(['name' => 'Ada', 'email' => 'ada@example.com']);

    postBillingAs($owner, '/api/v1/billing/checkout', ['plan' => 'max'])
        ->assertOk()
        ->assertExactJson(['url' => 'https://checkout.stripe.com/c/pay/cs_test_1']);

    $billingUrl = rtrim((string) config('app.url'), '/').'/account/billing';
    $customer   = fakeStripe()->sent('POST /v1/customers')[0];
    $session    = fakeStripe()->sent('POST /v1/checkout/sessions')[0];

    expect($customer)->toMatchArray(['email' => 'ada@example.com', 'name' => 'Ada', 'metadata' => ['user_id' => $owner->getKey()]])
        ->and($session['mode'])->toBe('subscription')
        ->and($session['customer'])->toBe('cus_new')
        ->and($session['client_reference_id'])->toBe($owner->getKey())
        ->and($session['line_items'])->toBe([['price' => 'price_max', 'quantity' => 1]])
        ->and($session['success_url'])->toBe($billingUrl.'?checkout=success')
        ->and($session['cancel_url'])->toBe($billingUrl.'?checkout=cancelled')
        ->and($session['subscription_data']['metadata'])->toMatchArray(['type' => 'default', 'user_id' => $owner->getKey(), 'plan' => 'max'])
        ->and($owner->fresh()->stripe_id)->toBe('cus_new')
        ->and($owner->fresh()->subscriptions()->count())->toBe(0);
});

test('reuses the Stripe customer on a second checkout', function (): void {
    stubStripeCheckout(customer: 'cus_existing');
    $owner = User::factory()->create();
    $owner->forceFill(['stripe_id' => 'cus_existing'])->save();

    postBillingAs($owner, '/api/v1/billing/checkout', ['plan' => 'pro'])->assertOk();

    expect(fakeStripe()->sent('POST /v1/customers'))->toBe([])
        ->and(fakeStripe()->sent('POST /v1/checkout/sessions')[0]['customer'])->toBe('cus_existing');
});

test("expires the owner's other open checkout sessions first", function (): void {
    stubStripeCheckout()
        ->forget('GET /v1/checkout/sessions')
        ->on('GET /v1/checkout/sessions', ['object' => 'list', 'has_more' => false, 'data' => [
            ['id' => 'cs_old_1', 'object' => 'checkout.session'],
            ['id' => 'cs_old_2', 'object' => 'checkout.session'],
        ]])
        ->on('POST /v1/checkout/sessions/*/expire', ['id' => 'cs_old', 'object' => 'checkout.session']);
    $owner = User::factory()->create();

    postBillingAs($owner, '/api/v1/billing/checkout', ['plan' => 'pro'])->assertOk();

    $calls = array_map(static fn (array $request): string => $request['method'].' '.$request['path'], fakeStripe()->requests);

    expect(fakeStripe()->sent('GET /v1/checkout/sessions')[0])->toMatchArray(['customer' => 'cus_new', 'status' => 'open'])
        ->and(array_values(array_filter($calls, static fn (string $call): bool => str_starts_with($call, 'POST /v1/checkout/'))))->toBe([
            'POST /v1/checkout/sessions/cs_old_1/expire',
            'POST /v1/checkout/sessions/cs_old_2/expire',
            'POST /v1/checkout/sessions',
        ]);
});

test('refuses a checkout URL that is not Stripe-hosted Checkout', function (string $url): void {
    Exceptions::fake();
    stubStripeCheckout($url);
    $owner = User::factory()->create();

    postBillingAs($owner, '/api/v1/billing/checkout', ['plan' => 'pro'])
        ->assertStatus(502)
        ->assertExactJson(['error' => [
            'code'    => 'billing_provider_error',
            'message' => 'We could not reach our payment provider. Nothing has changed; try again in a moment.',
        ]]);

    Exceptions::assertReported(RuntimeException::class);
})->with([
    'plain http'      => 'http://checkout.stripe.com/c/pay/cs_test_1',
    'other host'      => 'https://checkout.stripe.com.evil.example/c/pay/cs_test_1',
    'with a port'     => 'https://checkout.stripe.com:8443/c/pay/cs_test_1',
    'with a login'    => 'https://user:pass@checkout.stripe.com/c/pay/cs_test_1',
    'javascript link' => 'javascript:alert(1)',
]);

test('rejects an owner who already has a paid subscription', function (array $attributes): void {
    $owner = User::factory()->create();
    subscribe($owner, Plan::Pro, $attributes);

    postBillingAs($owner, '/api/v1/billing/checkout', ['plan' => 'max'])
        ->assertStatus(409)
        ->assertJsonPath('error.code', 'subscription_exists');

    expect(fakeStripe()->wasCalled())->toBeFalse();
})->with([
    'active'    => [[]],
    'past due'  => [['stripe_status' => 'past_due']],
    'canceling' => [['ends_at' => now()->addWeek()]],
]);

test('asks Stripe for live subscriptions before a second checkout', function (string $status): void {
    // The first Checkout was paid but its webhook has not arrived yet.
    stubStripeCheckout(customer: 'cus_existing')
        ->forget('GET /v1/subscriptions')
        ->on('GET /v1/subscriptions', ['object' => 'list', 'has_more' => false, 'data' => [
            stripeSubscriptionObject('sub_old', 'cus_existing', overrides: ['status' => 'canceled']),
            stripeSubscriptionObject('sub_live', 'cus_existing', overrides: ['status' => $status]),
        ]]);
    $owner = User::factory()->create();
    $owner->forceFill(['stripe_id' => 'cus_existing'])->save();

    postBillingAs($owner, '/api/v1/billing/checkout', ['plan' => 'pro'])
        ->assertStatus(409)
        ->assertJsonPath('error.code', 'subscription_exists');

    expect(fakeStripe()->sent('GET /v1/subscriptions')[0])->toMatchArray(['customer' => 'cus_existing', 'status' => 'all'])
        ->and(fakeStripe()->sent('POST /v1/checkout/sessions'))->toBe([]);
})->with(['active', 'past_due', 'trialing', 'incomplete', 'unpaid']);

test('lets an owner whose subscription ended subscribe again', function (): void {
    stubStripeCheckout();
    $owner = User::factory()->create();
    subscribe($owner, Plan::Pro, ['stripe_status' => 'canceled', 'ends_at' => now()->subDay()]);

    postBillingAs($owner, '/api/v1/billing/checkout', ['plan' => 'pro'])->assertOk();
});

test('returns 503 while paid plans are not configured', function (array $config): void {
    config($config);
    $owner = User::factory()->create();

    postBillingAs($owner, '/api/v1/billing/checkout', ['plan' => 'pro'])
        ->assertStatus(503)
        ->assertJsonPath('error.code', 'billing_unavailable');

    expect(fakeStripe()->wasCalled())->toBeFalse();
})->with([
    'no price'  => [['services.stripe.prices.pro' => null]],
    'no secret' => [['cashier.secret' => null]],
]);

test('accepts only paid plans', function (mixed $plan): void {
    postBillingAs(User::factory()->create(), '/api/v1/billing/checkout', ['plan' => $plan])
        ->assertStatus(422)
        ->assertJsonPath('error.code', 'validation_failed');
})->with(['free', 'enterprise', null]);
