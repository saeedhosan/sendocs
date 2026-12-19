<?php

declare(strict_types=1);

namespace App\Contact\Notifications;

use App\Contact\ContactTopic;
use Illuminate\Bus\Queueable;
use Illuminate\Contracts\Queue\ShouldQueue;
use Illuminate\Notifications\Messages\MailMessage;
use Illuminate\Notifications\Notification;

/**
 * Confirms to the sender that their message arrived.
 *
 * It never repeats the message or the name the sender typed, so the form
 * cannot be used to send chosen text to someone else's inbox.
 */
class ContactAutoReply extends Notification implements ShouldQueue
{
    use Queueable;

    public function __construct(public readonly ContactTopic $topic) {}

    /**
     * Get the notification's delivery channels.
     *
     * @return list<string>
     */
    public function via(object $notifiable): array
    {
        return ['mail'];
    }

    /**
     * Get the mail representation of the notification.
     */
    public function toMail(object $notifiable): MailMessage
    {
        $appName = (string) config('app.name');

        return (new MailMessage)
            ->subject('We received your message')
            ->line('Thanks for contacting '.$appName.'. Your '.mb_strtolower($this->topic->label()).' message has reached our team.')
            ->line('We usually reply within 1 to 2 business days. You can answer this email if you need to add anything.')
            ->line('If you did not send a message, you can ignore this email.');
    }
}
