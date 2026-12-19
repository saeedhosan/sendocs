<?php

declare(strict_types=1);

namespace App\Contact\Services;

use App\Contact\ContactTopic;
use App\Contact\Notifications\ContactAutoReply;
use App\Contact\Notifications\ContactMessageReceived;
use Illuminate\Support\Facades\Notification;

/**
 * Queue the two emails a contact message produces.
 *
 * Both sends are queued, so a provider outage never fails the request.
 */
final class ContactMailer
{
    /**
     * Deliver the message to the team inbox and confirm receipt to the sender.
     */
    public function send(string $name, string $email, ContactTopic $topic, string $message): void
    {
        Notification::route('mail', (string) config('mail.contact.address'))
            ->notify(new ContactMessageReceived($name, $email, $topic, $message));

        Notification::route('mail', $email)
            ->notify(new ContactAutoReply($topic));
    }
}
