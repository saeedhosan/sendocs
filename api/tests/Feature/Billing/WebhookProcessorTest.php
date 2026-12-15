<?php

declare(strict_types=1);

use App\Billing\Webhooks\WebhookEventHandler;
use App\Billing\Webhooks\WebhookProcessor;
use App\Models\BillingWebhookEvent;
use Illuminate\Support\Facades\Log;
use Illuminate\Support\Str;

/**
 * A handler that records calls and fails a set number of times first.
 */
final class ScriptedWebhookHandler implements WebhookEventHandler
{
    /** @var list<string> */
    public array $handled = [];

    public function __construct(public int $failuresLeft = 0) {}

    public function handle(BillingWebhookEvent $event): void
    {
        $this->handled[] = $event->provider_event_id;

        if ($this->failuresLeft > 0) {
            $this->failuresLeft--;

            throw new RuntimeException('Stripe is unreachable.');
        }
    }
}

function webhookEvent(array $attributes = []): BillingWebhookEvent
{
    $event = new BillingWebhookEvent();
    $event->forceFill([
        'id'                => (string) Str::uuid7(),
        'provider'          => 'stripe',
        'provider_event_id' => 'evt_'.Str::random(8),
        'event_type'        => 'invoice.paid',
        'status'            => BillingWebhookEvent::STATUS_PENDING,
        'next_retry_at'     => now(),
        ...$attributes,
    ])->save();

    return $event;
}

function processorWith(ScriptedWebhookHandler $handler): WebhookProcessor
{
    app()->instance(WebhookEventHandler::class, $handler);

    return app(WebhookProcessor::class);
}

test('marks a handled event processed', function (): void {
    $handler = new ScriptedWebhookHandler();
    $event   = webhookEvent();

    expect(processorWith($handler)->process($event->getKey()))->toBeTrue();

    $event->refresh();

    expect($handler->handled)->toBe([$event->provider_event_id])
        ->and($event->status)->toBe(BillingWebhookEvent::STATUS_PROCESSED)
        ->and($event->attempt_count)->toBe(1)
        ->and($event->processed_at)->not->toBeNull()
        ->and($event->next_retry_at)->toBeNull();
});

test('processes an event only once', function (): void {
    $handler   = new ScriptedWebhookHandler();
    $event     = webhookEvent();
    $processor = processorWith($handler);

    $processor->process($event->getKey());

    expect($processor->process($event->getKey()))->toBeFalse()
        ->and($handler->handled)->toHaveCount(1);
});

test('records a failure and schedules a retry with backoff', function (): void {
    $handler   = new ScriptedWebhookHandler(failuresLeft: 2);
    $event     = webhookEvent();
    $processor = processorWith($handler);

    expect($processor->process($event->getKey()))->toBeFalse();

    $event->refresh();

    expect($event->status)->toBe(BillingWebhookEvent::STATUS_FAILED)
        ->and($event->attempt_count)->toBe(1)
        ->and($event->last_error)->toBe('RuntimeException: Stripe is unreachable.')
        ->and($event->next_retry_at->diffInSeconds(now(), true))->toBeGreaterThan(55);

    // Not due yet, so neither a direct call nor the sweep retries it.
    expect($processor->process($event->getKey()))->toBeFalse()
        ->and($processor->processDue())->toBe(0);

    $this->travel(61)->seconds();
    expect($processor->processDue())->toBe(0);
    expect($event->fresh()->next_retry_at->diffInSeconds(now(), true))->toBeGreaterThan(115);

    $this->travel(121)->seconds();
    expect($processor->processDue())->toBe(1)
        ->and($event->fresh()->status)->toBe(BillingWebhookEvent::STATUS_PROCESSED)
        ->and($event->fresh()->attempt_count)->toBe(3)
        ->and($event->fresh()->last_error)->toBeNull();
});

test('alerts once an event has failed repeatedly', function (): void {
    Log::spy();
    $event = webhookEvent(['attempt_count' => WebhookProcessor::ALERT_AFTER_ATTEMPTS - 1]);

    processorWith(new ScriptedWebhookHandler(failuresLeft: 1))->process($event->getKey());

    Log::shouldHaveReceived('critical')->once()->withArgs(
        fn (string $message, array $context): bool => $context['provider_event_id'] === $event->provider_event_id
            && $context['attempts']                                                 === WebhookProcessor::ALERT_AFTER_ATTEMPTS,
    );
});

test('reclaims an event whose worker was interrupted', function (): void {
    $handler = new ScriptedWebhookHandler();
    $stale   = webhookEvent([
        'status'          => BillingWebhookEvent::STATUS_PROCESSING,
        'attempt_count'   => 1,
        'last_attempt_at' => now()->subMinutes(WebhookProcessor::STALE_AFTER_MINUTES + 1),
    ]);
    $active = webhookEvent([
        'status'          => BillingWebhookEvent::STATUS_PROCESSING,
        'attempt_count'   => 1,
        'last_attempt_at' => now()->subMinute(),
    ]);

    expect(processorWith($handler)->processDue())->toBe(1)
        ->and($handler->handled)->toBe([$stale->provider_event_id])
        ->and($stale->fresh()->status)->toBe(BillingWebhookEvent::STATUS_PROCESSED)
        ->and($active->fresh()->status)->toBe(BillingWebhookEvent::STATUS_PROCESSING);
});

test('the scheduled command processes due events', function (): void {
    app()->instance(WebhookEventHandler::class, new ScriptedWebhookHandler());
    $event = webhookEvent();

    test()->artisan('billing:webhooks')->assertExitCode(0);

    expect($event->fresh()->status)->toBe(BillingWebhookEvent::STATUS_PROCESSED);
});

test('a verified delivery is processed by its queued job', function (): void {
    config(['services.stripe.webhook_secret' => 'whsec_job']);
    $handler = new ScriptedWebhookHandler();
    app()->instance(WebhookEventHandler::class, $handler);

    $payload   = json_encode(['id' => 'evt_job', 'object' => 'event', 'type' => 'invoice.paid', 'data' => ['object' => []]], JSON_THROW_ON_ERROR);
    $timestamp = time();
    $signature = "t={$timestamp},v1=".hash_hmac('sha256', "{$timestamp}.{$payload}", 'whsec_job');

    test()->call('POST', '/api/v1/billing/webhooks/stripe', [], [], [], [
        'CONTENT_TYPE'          => 'application/json',
        'HTTP_ACCEPT'           => 'application/json',
        'HTTP_STRIPE_SIGNATURE' => $signature,
    ], $payload)->assertOk();

    expect($handler->handled)->toBe(['evt_job'])
        ->and(BillingWebhookEvent::query()->sole()->status)->toBe(BillingWebhookEvent::STATUS_PROCESSED);
});
