<?php

declare(strict_types=1);

use App\Contact\ContactTopic;
use App\Contact\Notifications\ContactAutoReply;
use App\Contact\Notifications\ContactMessageReceived;
use Illuminate\Notifications\AnonymousNotifiable;
use Illuminate\Support\Facades\Notification;

beforeEach(function (): void {
    Notification::fake();
    config(['mail.contact.address' => 'team@sendocs.test']);
});

/**
 * A valid contact form submission, with any field overridden.
 *
 * @param  array<string, mixed>  $overrides
 * @return array<string, mixed>
 */
function contactMessage(array $overrides = []): array
{
    return [
        'name'    => 'Ada Lovelace',
        'email'   => 'ada@example.com',
        'topic'   => 'billing',
        'message' => 'How do I change my plan before renewal?',
        ...$overrides,
    ];
}

it('delivers the message to the team inbox with the sender as reply-to', function (): void {
    $this->postJson('/api/v1/contact', contactMessage())
        ->assertStatus(202);

    Notification::assertSentOnDemand(
        ContactMessageReceived::class,
        function (ContactMessageReceived $sent, array $channels, AnonymousNotifiable $notifiable): bool {
            $mail = $sent->toMail($notifiable);

            return $notifiable->routes['mail'] === 'team@sendocs.test'
                && $sent->topic                === ContactTopic::Billing
                && $mail->replyTo              === [['ada@example.com', 'Ada Lovelace']]
                && str_contains((string) $mail->subject, '[Billing]')
                && in_array('How do I change my plan before renewal?', $mail->introLines, true);
        },
    );
});

it('confirms receipt to the sender without repeating their message', function (): void {
    $this->postJson('/api/v1/contact', contactMessage())
        ->assertStatus(202);

    Notification::assertSentOnDemand(
        ContactAutoReply::class,
        function (ContactAutoReply $sent, array $channels, AnonymousNotifiable $notifiable): bool {
            $rendered = implode(' ', $sent->toMail($notifiable)->introLines);

            return $notifiable->routes['mail'] === 'ada@example.com'
                && ! str_contains($rendered, 'How do I change my plan')
                && ! str_contains($rendered, 'Ada Lovelace');
        },
    );
});

it('normalizes the sender email', function (): void {
    $this->postJson('/api/v1/contact', contactMessage(['email' => '  ADA@Example.com ']))
        ->assertStatus(202);

    Notification::assertSentOnDemand(
        ContactAutoReply::class,
        fn (ContactAutoReply $sent, array $channels, AnonymousNotifiable $notifiable): bool => $notifiable->routes['mail'] === 'ada@example.com',
    );
});

it('answers a filled honeypot with 202 and sends nothing', function (): void {
    $this->postJson('/api/v1/contact', contactMessage(['website' => 'https://spam.example']))
        ->assertStatus(202);

    Notification::assertNothingSent();
});

it('rejects invalid fields with the validation envelope', function (array $overrides, string $field): void {
    $this->postJson('/api/v1/contact', contactMessage($overrides))
        ->assertStatus(422)
        ->assertJsonPath('error.code', 'validation_failed')
        ->assertJsonStructure(['error' => ['details' => [$field]]]);

    Notification::assertNothingSent();
})->with([
    'missing name'  => [['name' => ''], 'name'],
    'bad email'     => [['email' => 'not-an-email'], 'email'],
    'unknown topic' => [['topic' => 'jobs'], 'topic'],
    'short message' => [['message' => 'Hi'], 'message'],
    'long message'  => [['message' => str_repeat('a', 5001)], 'message'],
]);

it('limits each address to five messages an hour', function (): void {
    foreach (range(1, 5) as $attempt) {
        $this->postJson('/api/v1/contact', contactMessage())->assertStatus(202);
    }

    $this->postJson('/api/v1/contact', contactMessage())
        ->assertStatus(429)
        ->assertJsonPath('error.code', 'rate_limited');
});

it('accepts the other topic', function (): void {
    $this->postJson('/api/v1/contact', contactMessage(['topic' => 'other']))
        ->assertStatus(202);

    Notification::assertSentOnDemand(
        ContactMessageReceived::class,
        fn (ContactMessageReceived $sent): bool => $sent->topic === ContactTopic::Other,
    );
});
