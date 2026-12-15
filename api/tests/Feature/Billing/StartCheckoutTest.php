<?php

declare(strict_types=1);

use App\Auth\Services\CsrfTokenService;
use App\Auth\Services\SessionService;
use App\Billing\Contracts\BillingProvider;
use App\Billing\SubscriptionStatus;
use App\Models\User;
use Illuminate\Testing\TestResponse;
use Tests\Support\FakeBillingProvider;

function fakeBillingProvider(bool $available = true): FakeBillingProvider
{
    $provider = new FakeBillingProvider($available);
    app()->instance(BillingProvider::class, $provider);

    return $provider;
}

function startCheckoutAs(User $owner, array $payload = ['plan' => 'pro']): TestResponse
{
    $session = app(SessionService::class)->issue($owner);
    test()->withCredentials();
    useDevice(queuedSessionToken());

    return test()->postJson('/api/v1/billing/checkout', $payload, [
        'X-CSRF-Token' => app(CsrfTokenService::class)->derive($session->getKey()),
    ]);
}

test('returns a hosted checkout url and stores the provider customer', function (): void {
    $provider = fakeBillingProvider();
    $owner    = User::factory()->create();

    startCheckoutAs($owner, ['plan' => 'max'])
        ->assertOk()
        ->assertExactJson(['url' => 'https://checkout.stripe.test/cs_fake_1']);

    $billingUrl = rtrim((string) config('app.url'), '/').'/account/billing';

    expect($provider->checkouts)->toHaveCount(1)
        ->and($provider->checkouts[0]['plan']->value)->toBe('max')
        ->and($provider->checkouts[0]['customerId'])->toBe('cus_fake_1')
        ->and($provider->checkouts[0]['successUrl'])->toBe($billingUrl.'?checkout=success')
        ->and($provider->checkouts[0]['cancelUrl'])->toBe($billingUrl.'?checkout=cancelled');

    $subscription = $owner->subscription()->sole();

    expect($subscription->provider)->toBe('stripe')
        ->and($subscription->provider_customer_id)->toBe('cus_fake_1')
        ->and($subscription->status)->toBe(SubscriptionStatus::Free)
        ->and($owner->fresh()->plan)->toBe(User::PLAN_FREE);
});

test('reuses the provider customer on a second checkout', function (): void {
    $provider = fakeBillingProvider();
    $owner    = User::factory()->create();

    startCheckoutAs($owner)->assertOk();
    startCheckoutAs($owner)->assertOk();

    expect($provider->customersCreated)->toBe(['cus_fake_1'])
        ->and(array_column($provider->checkouts, 'customerId'))->toBe(['cus_fake_1', 'cus_fake_1']);
});

test('rejects an owner who already has a paid subscription', function (): void {
    $provider = fakeBillingProvider();
    $owner    = User::factory()->create();
    $owner->forceFill(['plan' => User::PLAN_PRO])->save();
    $owner->subscription->forceFill(['status' => SubscriptionStatus::Active])->save();

    startCheckoutAs($owner, ['plan' => 'max'])
        ->assertStatus(409)
        ->assertJsonPath('error.code', 'subscription_exists');

    expect($provider->checkouts)->toBe([]);
});

test('returns 503 while paid plans are not configured', function (): void {
    $provider = fakeBillingProvider(available: false);

    startCheckoutAs(User::factory()->create())
        ->assertStatus(503)
        ->assertJsonPath('error.code', 'billing_unavailable');

    expect($provider->customersCreated)->toBe([]);
});

test('accepts only paid plans', function (): void {
    fakeBillingProvider();

    foreach ([[], ['plan' => 'free'], ['plan' => 'enterprise']] as $payload) {
        startCheckoutAs(User::factory()->create(), $payload)
            ->assertStatus(422)
            ->assertJsonPath('error.code', 'validation_failed');
    }
});

test('requires an authenticated owner and a csrf token', function (): void {
    fakeBillingProvider();

    test()->postJson('/api/v1/billing/checkout', ['plan' => 'pro'])
        ->assertStatus(401)
        ->assertJsonPath('error.code', 'unauthenticated');

    app(SessionService::class)->issue(User::factory()->create());
    test()->withCredentials();
    useDevice(queuedSessionToken());

    test()->postJson('/api/v1/billing/checkout', ['plan' => 'pro'])
        ->assertStatus(403)
        ->assertJsonPath('error.code', 'csrf_failed');
});
