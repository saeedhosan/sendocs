<?php

declare(strict_types=1);

namespace App\Contact\Notifications;

use App\Contact\ContactTopic;
use Illuminate\Bus\Queueable;
use Illuminate\Contracts\Queue\ShouldQueue;
use Illuminate\Notifications\Messages\MailMessage;
use Illuminate\Notifications\Notification;

/**
 * A contact form message, delivered to the team inbox.
 *
 * Reply-To is the sender, so answering the email answers the person.
 */
class ContactMessageReceived extends Notification implements ShouldQueue
{
    use Queueable;

    public function __construct(
        public readonly string $senderName,
        public readonly string $senderEmail,
        public readonly ContactTopic $topic,
        public readonly string $body,
    ) {}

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
        return (new MailMessage)
            ->subject('['.$this->topic->label().'] Contact message from '.$this->senderName)
            ->replyTo($this->senderEmail, $this->senderName)
            ->greeting('New '.mb_strtolower($this->topic->label()).' message')
            ->line('From: '.$this->senderName.' <'.$this->senderEmail.'>')
            ->line('Topic: '.$this->topic->label())
            ->line('Message:')
            ->line($this->body)
            ->salutation('Reply to this email to answer the sender.');
    }
}
