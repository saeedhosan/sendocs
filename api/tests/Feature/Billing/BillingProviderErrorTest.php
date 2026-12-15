<?php

declare(strict_types=1);

use App\Auth\Services\CsrfTokenService;
use App\Auth\Services\SessionService;
use App\Billing\Contracts\BillingProvider;
use App\Billing\Stripe\StripeErrorBoundary;
use App\Models\User;
use Illuminate\Support\Facades\Exceptions;
use Stripe\Exception\InvalidRequestException;
use Tests\Support\FakeBillingProvider;

test('a Stripe failure is reported and answered without its details', function (): void {
    Exceptions::fake();

    $provider           = new FakeBillingProvider();
    $provider->failWith = InvalidRequestException::factory(
        'No such price: price_secret_123; request req_abc',
        400,
        null,
        null,
        null,
        'resource_missing',
        'line_items[0][price]',
    );
    app()->instance(BillingProvider::class, new StripeErrorBoundary($provider));

    $owner   = User::factory()->create();
    $session = app(SessionService::class)->issue($owner);
    $this->withCredentials();
    useDevice(queuedSessionToken());

    $response = $this->postJson('/api/v1/billing/checkout', ['plan' => 'pro'], [
        'X-CSRF-Token' => app(CsrfTokenService::class)->derive($session->getKey()),
    ]);

    $response->assertStatus(502)->assertExactJson(['error' => [
        'code'    => 'billing_provider_error',
        'message' => 'We could not reach our payment provider. Nothing has changed; try again in a moment.',
    ]]);

    expect($response->getContent())->not->toContain('price_secret_123')
        ->not->toContain('req_abc')
        ->not->toContain('line_items');

    Exceptions::assertReported(InvalidRequestException::class);
});

test('passes through everything else the provider does', function (): void {
    $provider = new FakeBillingProvider();
    $boundary = new StripeErrorBoundary($provider);

    expect($boundary->name())->toBe('stripe')
        ->and($boundary->createCustomer(User::factory()->create()))->toBe('cus_fake_1');
});
