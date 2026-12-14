<?php

declare(strict_types=1);

use App\Billing\Jobs\ProcessBillingWebhookEvent;
use App\Models\BillingWebhookEvent;
use Illuminate\Support\Facades\Queue;
use Illuminate\Testing\TestResponse;

const STRIPE_TEST_WEBHOOK_SECRET = 'whsec_test_secret';

beforeEach(function (): void {
    config(['services.stripe.webhook_secret' => STRIPE_TEST_WEBHOOK_SECRET]);
    Queue::fake();
});

function stripeEventPayload(string $id = 'evt_1', string $type = 'checkout.session.completed'): string
{
    return json_encode([
        'id'     => $id,
        'object' => 'event',
        'type'   => $type,
        'data'   => ['object' => ['id' => 'cs_test_1', 'object' => 'checkout.session']],
    ], JSON_THROW_ON_ERROR);
}

function stripeSignature(string $payload, string $secret = STRIPE_TEST_WEBHOOK_SECRET, ?int $timestamp = null): string
{
    $timestamp ??= time();

    return "t={$timestamp},v1=".hash_hmac('sha256', "{$timestamp}.{$payload}", $secret);
}

function postStripeWebhook(string $payload, ?string $signature): TestResponse
{
    $headers = ['CONTENT_TYPE' => 'application/json', 'HTTP_ACCEPT' => 'application/json'];

    if ($signature !== null) {
        $headers['HTTP_STRIPE_SIGNATURE'] = $signature;
    }

    return test()->call('POST', '/api/v1/billing/webhooks/stripe', [], [], [], $headers, $payload);
}

test('records a verified event as pending and queues it', function (): void {
    $payload = stripeEventPayload();

    postStripeWebhook($payload, stripeSignature($payload))
        ->assertOk()
        ->assertExactJson(['received' => true]);

    $event = BillingWebhookEvent::query()->sole();

    expect($event->provider)->toBe('stripe')
        ->and($event->provider_event_id)->toBe('evt_1')
        ->and($event->event_type)->toBe('checkout.session.completed')
        ->and($event->status)->toBe(BillingWebhookEvent::STATUS_PENDING)
        ->and($event->attempt_count)->toBe(0)
        ->and($event->next_retry_at)->not->toBeNull();

    Queue::assertPushed(ProcessBillingWebhookEvent::class, fn (ProcessBillingWebhookEvent $job): bool => $job->eventId === $event->getKey());
});

test('acknowledges a duplicate delivery and records it once', function (): void {
    $payload = stripeEventPayload();

    postStripeWebhook($payload, stripeSignature($payload))->assertOk();
    postStripeWebhook($payload, stripeSignature($payload))->assertOk();

    expect(BillingWebhookEvent::query()->count())->toBe(1);
    Queue::assertPushed(ProcessBillingWebhookEvent::class, 1);
});

test('rejects a missing, forged, or stale signature', function (): void {
    $payload = stripeEventPayload();

    foreach ([
        null,
        'garbage',
        stripeSignature($payload, 'whsec_someone_else'),
        stripeSignature($payload, timestamp: time() - 3600),
        stripeSignature(stripeEventPayload('evt_other'), STRIPE_TEST_WEBHOOK_SECRET),
    ] as $signature) {
        postStripeWebhook($payload, $signature)
            ->assertStatus(400)
            ->assertJsonPath('error.code', 'invalid_signature');
    }

    expect(BillingWebhookEvent::query()->count())->toBe(0);
});

test('returns 503 while the webhook secret is not configured', function (): void {
    config(['services.stripe.webhook_secret' => null]);
    $payload = stripeEventPayload();

    postStripeWebhook($payload, stripeSignature($payload))
        ->assertStatus(503)
        ->assertJsonPath('error.code', 'billing_unavailable');

    expect(BillingWebhookEvent::query()->count())->toBe(0);
});
