<?php

declare(strict_types=1);

use App\Auth\Services\CsrfTokenService;
use App\Auth\Services\SessionService;
use App\Billing\Contracts\BillingProvider;
use App\Billing\Data\ProviderSubscription;
use App\Billing\Plan;
use App\Billing\Stripe\StripeErrorBoundary;
use App\Billing\SubscriptionStatus;
use App\Billing\Support\OwnerBillingLock;
use App\Models\Session;
use App\Models\User;
use Carbon\CarbonImmutable;
use Illuminate\Support\Facades\Cache;
use Illuminate\Testing\TestResponse;
use Stripe\Exception\ApiConnectionException;
use Tests\Support\FakeBillingProvider;

/*
 * Cross-cutting checks for every owner billing endpoint: who may call it, that
 * a forged request cannot change a plan, and that duplicate requests cannot
 * run two billing changes for one owner at once.
 */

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

    $this->free = User::factory()->create();

    $this->paid = User::factory()->create();
    $this->paid->forceFill(['plan' => User::PLAN_PRO])->save();
    $this->paid->subscription->forceFill([
        'provider'                 => 'stripe',
        'provider_customer_id'     => 'cus_1',
        'provider_subscription_id' => 'sub_1',
        'status'                   => SubscriptionStatus::Active,
        'current_period_start'     => $start,
        'current_period_end'       => $start->addMonth(),
    ])->save();
});

/**
 * Each owner billing endpoint, with a payload and the owner it applies to.
 *
 * @return array<string, array{0: string, 1: array<string, string>, 2: string}>
 */
function billingEndpoints(): array
{
    return [
        'checkout' => ['/api/v1/billing/checkout', ['plan' => 'pro'], 'free'],
        'plan'     => ['/api/v1/billing/subscription/plan', ['plan' => 'max'], 'paid'],
        'cancel'   => ['/api/v1/billing/subscription/cancel', [], 'paid'],
        'resume'   => ['/api/v1/billing/subscription/resume', [], 'paid'],
    ];
}

/**
 * Sign the owner in on this test's client and return their session.
 */
function billingSessionFor(User $owner): Session
{
    $session = app(SessionService::class)->issue($owner);
    test()->withCredentials();
    useDevice(queuedSessionToken());

    return $session;
}

function postBilling(string $url, array $payload, ?string $csrf): TestResponse
{
    return test()->postJson($url, $payload, $csrf === null ? [] : ['X-CSRF-Token' => $csrf]);
}

function providerWasCalled(FakeBillingProvider $provider): bool
{
    return $provider->checkouts !== [] || $provider->planChanges !== [] || $provider->cancelAtPeriodEndCalls !== [];
}

test('requires a signed-in owner', function (string $url, array $payload): void {
    postBilling($url, $payload, null)
        ->assertUnauthorized()
        ->assertJsonPath('error.code', 'unauthenticated');

    expect(providerWasCalled($this->provider))->toBeFalse();
})->with(billingEndpoints());

test('rejects an expired session', function (string $url, array $payload, string $who): void {
    $session = billingSessionFor($this->{$who});
    $csrf    = app(CsrfTokenService::class)->derive($session->getKey());
    $session->forceFill(['expires_at' => now()->subMinute()])->save();

    postBilling($url, $payload, $csrf)->assertUnauthorized();

    expect(providerWasCalled($this->provider))->toBeFalse();
})->with(billingEndpoints());

test('rejects a missing or foreign CSRF token', function (string $url, array $payload, string $who): void {
    $other = app(SessionService::class)->issue(User::factory()->create());
    billingSessionFor($this->{$who});

    postBilling($url, $payload, null)->assertForbidden()->assertJsonPath('error.code', 'csrf_failed');
    postBilling($url, $payload, app(CsrfTokenService::class)->derive($other->getKey()))
        ->assertForbidden()
        ->assertJsonPath('error.code', 'csrf_failed');

    expect(providerWasCalled($this->provider))->toBeFalse();
})->with(billingEndpoints());

test('refuses a duplicate request while one is running for the owner', function (string $url, array $payload, string $who): void {
    $owner   = $this->{$who};
    $session = billingSessionFor($owner);
    $held    = Cache::lock('billing:owner:'.$owner->getKey(), OwnerBillingLock::SECONDS);
    $held->get();

    postBilling($url, $payload, app(CsrfTokenService::class)->derive($session->getKey()))
        ->assertStatus(409)
        ->assertJsonPath('error.code', 'billing_in_progress');

    expect(providerWasCalled($this->provider))->toBeFalse();

    // Once the first request finishes, the owner can go again.
    $held->release();

    postBilling($url, $payload, app(CsrfTokenService::class)->derive($session->getKey()))->assertSuccessful();
})->with(billingEndpoints());

test('releases the lock when the provider fails', function (): void {
    app()->instance(BillingProvider::class, new StripeErrorBoundary($this->provider));
    $this->provider->failWith = new ApiConnectionException('connection reset');
    $session                  = billingSessionFor($this->paid);
    $csrf                     = app(CsrfTokenService::class)->derive($session->getKey());

    postBilling('/api/v1/billing/subscription/cancel', [], $csrf)->assertStatus(502);

    $this->provider->failWith = null;

    postBilling('/api/v1/billing/subscription/cancel', [], $csrf)->assertNoContent();
});

test('ignores plan and status sent by the browser', function (): void {
    $session = billingSessionFor($this->free);

    postBilling('/api/v1/billing/checkout', [
        'plan'          => 'max',
        'status'        => 'active',
        'user_id'       => $this->paid->getKey(),
        'requests_used' => 0,
    ], app(CsrfTokenService::class)->derive($session->getKey()))->assertOk();

    // Starting Checkout grants nothing; only Stripe's confirmed state does.
    expect($this->free->fresh()->plan)->toBe(User::PLAN_FREE)
        ->and($this->free->subscription()->sole()->status)->toBe(SubscriptionStatus::Free)
        ->and($this->paid->fresh()->plan)->toBe(User::PLAN_PRO);
});

test('a checkout return URL does not change the plan', function (): void {
    billingSessionFor($this->free);

    $this->getJson('/api/v1/account/usage?checkout=success&plan=max')
        ->assertOk()
        ->assertJsonPath('plan', 'free')
        ->assertJsonPath('subscription.status', 'free');
});

test('a webhook without a valid signature changes nothing', function (): void {
    config(['services.stripe.webhook_secret' => 'whsec_real']);
    $payload   = json_encode(['id' => 'evt_forged', 'object' => 'event', 'type' => 'checkout.session.completed'], JSON_THROW_ON_ERROR);
    $timestamp = time();

    $this->call('POST', '/api/v1/billing/webhooks/stripe', [], [], [], [
        'CONTENT_TYPE'          => 'application/json',
        'HTTP_ACCEPT'           => 'application/json',
        'HTTP_STRIPE_SIGNATURE' => "t={$timestamp},v1=".hash_hmac('sha256', "{$timestamp}.{$payload}", 'whsec_guess'),
    ], $payload)->assertStatus(400)->assertJsonPath('error.code', 'invalid_signature');

    expect($this->free->fresh()->plan)->toBe(User::PLAN_FREE);
});
