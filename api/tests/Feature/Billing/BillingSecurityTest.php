<?php

declare(strict_types=1);

use App\Auth\Services\CsrfTokenService;
use App\Auth\Services\SessionService;
use App\Billing\Plan;
use App\Billing\Support\OwnerBillingLock;
use App\Models\User;
use Illuminate\Support\Facades\Cache;
use Illuminate\Testing\TestResponse;

/*
 * Cross-cutting checks for every owner billing endpoint: who may call it, that
 * a forged request cannot change a plan, and that duplicate requests cannot
 * run two billing changes for one owner at once.
 */

beforeEach(function (): void {
    $this->free = User::factory()->create();

    $this->paid = User::factory()->create();
    $this->paid->forceFill(['stripe_id' => 'cus_1'])->save();
    $this->subscription = subscribe($this->paid, Plan::Pro);

    stubStripeCheckout()
        ->on('GET /v1/subscriptions/*', stripeObjectFor($this->subscription))
        ->on('POST /v1/subscriptions/*', stripeObjectFor($this->subscription, price: 'price_max'))
        ->on('GET /v1/subscription_items/*', ['id' => 'si_1', 'object' => 'subscription_item', 'current_period_end' => now()->addWeek()->getTimestamp()]);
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

function postBilling(string $url, array $payload, ?string $csrf): TestResponse
{
    return test()->postJson($url, $payload, $csrf === null ? [] : ['X-CSRF-Token' => $csrf]);
}

test('requires a signed-in owner', function (string $url, array $payload): void {
    postBilling($url, $payload, null)
        ->assertUnauthorized()
        ->assertJsonPath('error.code', 'unauthenticated');

    expect(fakeStripe()->wasCalled())->toBeFalse();
})->with(billingEndpoints());

test('rejects an expired session', function (string $url, array $payload, string $who): void {
    $session = app(SessionService::class)->issue($this->{$who});
    $this->withCredentials();
    useDevice(queuedSessionToken());
    $csrf = app(CsrfTokenService::class)->derive($session->getKey());
    $session->forceFill(['expires_at' => now()->subMinute()])->save();

    postBilling($url, $payload, $csrf)->assertUnauthorized();

    expect(fakeStripe()->wasCalled())->toBeFalse();
})->with(billingEndpoints());

test('rejects a missing or foreign CSRF token', function (string $url, array $payload, string $who): void {
    $other = app(SessionService::class)->issue(User::factory()->create());
    billingCsrfFor($this->{$who});

    postBilling($url, $payload, null)->assertForbidden()->assertJsonPath('error.code', 'csrf_failed');
    postBilling($url, $payload, app(CsrfTokenService::class)->derive($other->getKey()))
        ->assertForbidden()
        ->assertJsonPath('error.code', 'csrf_failed');

    expect(fakeStripe()->wasCalled())->toBeFalse();
})->with(billingEndpoints());

test('refuses a duplicate request while one is running for the owner', function (string $url, array $payload, string $who): void {
    $owner = $this->{$who};
    $csrf  = billingCsrfFor($owner);
    $held  = Cache::lock('billing:owner:'.$owner->getKey(), OwnerBillingLock::SECONDS);
    $held->get();

    postBilling($url, $payload, $csrf)
        ->assertStatus(409)
        ->assertJsonPath('error.code', 'billing_in_progress');

    expect(fakeStripe()->wasCalled())->toBeFalse();

    // Once the first request finishes, the owner can go again.
    $held->release();

    postBilling($url, $payload, $csrf)->assertSuccessful();
})->with(billingEndpoints());

test('releases the lock when Stripe fails', function (): void {
    fakeStripe()->forget('POST /v1/subscriptions/*')->failOn('POST /v1/subscriptions/*');
    $csrf = billingCsrfFor($this->paid);

    postBilling('/api/v1/billing/subscription/cancel', [], $csrf)->assertStatus(502);

    fakeStripe()->forget('POST /v1/subscriptions/*')->on('POST /v1/subscriptions/*', stripeObjectFor($this->subscription));

    postBilling('/api/v1/billing/subscription/cancel', [], $csrf)->assertNoContent();
});

test('ignores plan and status sent by the browser', function (): void {
    postBilling('/api/v1/billing/checkout', [
        'plan'          => 'max',
        'status'        => 'active',
        'user_id'       => $this->paid->getKey(),
        'requests_used' => 0,
    ], billingCsrfFor($this->free))->assertOk();

    // Starting Checkout grants nothing; only Stripe's signed webhook does.
    expect($this->free->fresh()->effectivePlan())->toBe(Plan::Free)
        ->and($this->free->subscriptions()->count())->toBe(0)
        ->and($this->paid->fresh()->effectivePlan())->toBe(Plan::Pro);
});

test('a checkout return URL does not change the plan', function (): void {
    billingCsrfFor($this->free);

    $this->getJson('/api/v1/account/usage?checkout=success&plan=max')
        ->assertOk()
        ->assertJsonPath('plan', 'free')
        ->assertJsonPath('subscription.status', 'free');
});

test('a webhook without a valid signature changes nothing', function (): void {
    $this->free->forceFill(['stripe_id' => 'cus_free'])->save();
    [$payload, $signature] = signedStripeEvent(
        'customer.subscription.created',
        stripeSubscriptionObject('sub_forged', 'cus_free', 'price_max'),
        secret: 'whsec_guess',
    );

    $this->call('POST', '/api/v1/billing/webhooks/stripe', server: [
        'CONTENT_TYPE'          => 'application/json',
        'HTTP_ACCEPT'           => 'application/json',
        'HTTP_STRIPE_SIGNATURE' => $signature,
    ], content: $payload)->assertStatus(400)->assertJsonPath('error.code', 'invalid_signature');

    expect($this->free->fresh()->effectivePlan())->toBe(Plan::Free)
        ->and($this->free->subscriptions()->count())->toBe(0);
});
