<?php

declare(strict_types=1);

use App\Billing\Plan;
use App\Models\User;
use Illuminate\Support\Facades\Exceptions;
use Illuminate\Testing\TestResponse;
use Laravel\Cashier\Cashier;
use Laravel\Cashier\Exceptions\SubscriptionUpdateFailure;
use Stripe\Exception\InvalidRequestException;

/*
 * Stripe's own error text, request ids, and parameter names never reach an
 * API response: the failure is reported and answered with a generic 502.
 */

function assertGenericStripeError(TestResponse $response): void
{
    $response->assertStatus(502)->assertExactJson(['error' => [
        'code'    => 'billing_provider_error',
        'message' => 'We could not reach our payment provider. Nothing has changed; try again in a moment.',
    ]]);

    expect($response->getContent())->not->toContain('cus_secret123')
        ->not->toContain('req_abc123');
}

test('a Stripe failure during checkout is reported and answered without its details', function (): void {
    Exceptions::fake();
    stubStripeCheckout()->forget('POST /v1/checkout/sessions')->failOn('POST /v1/checkout/sessions');

    assertGenericStripeError(postBillingAs(User::factory()->create(), '/api/v1/billing/checkout', ['plan' => 'pro']));

    Exceptions::assertReported(InvalidRequestException::class);
});

test('a Stripe failure while changing plans is answered without its details', function (string $action, array $payload): void {
    Exceptions::fake();
    $owner = User::factory()->create();
    $owner->forceFill(['stripe_id' => 'cus_1'])->save();
    subscribe($owner, Plan::Pro);
    fakeStripe()->failOn('GET /v1/subscriptions/*')->failOn('POST /v1/subscriptions/*');

    assertGenericStripeError(postBillingAs($owner, "/api/v1/billing/subscription/{$action}", $payload));

    Exceptions::assertReported(InvalidRequestException::class);
})->with([
    'plan'   => ['plan', ['plan' => 'max']],
    'cancel' => ['cancel', []],
]);

test('a Cashier refusal is answered the same way', function (): void {
    Exceptions::fake();
    $owner = User::factory()->create();
    $owner->forceFill(['stripe_id' => 'cus_1'])->save();
    $subscription = subscribe($owner, Plan::Pro);
    fakeStripe()->on('GET /v1/subscriptions/*', stripeObjectFor($subscription));

    // Cashier will not swap a subscription whose first payment is incomplete.
    $subscription->forceFill(['stripe_status' => 'incomplete'])->save();
    Cashier::keepIncompleteSubscriptionsActive();

    try {
        assertGenericStripeError(postBillingAs($owner, '/api/v1/billing/subscription/plan', ['plan' => 'max']));
    } finally {
        Cashier::$deactivateIncomplete = true;
    }

    Exceptions::assertReported(SubscriptionUpdateFailure::class);
});
