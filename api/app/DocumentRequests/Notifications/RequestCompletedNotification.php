<?php

declare(strict_types=1);

namespace App\DocumentRequests\Notifications;

use Illuminate\Bus\Queueable;
use Illuminate\Contracts\Queue\ShouldQueue;
use Illuminate\Notifications\Messages\MailMessage;
use Illuminate\Notifications\Notification;

/**
 * Tells the owner that every item in a request has a file.
 *
 * The title is shown only in the subject, which is plain text, because the body
 * is rendered as Markdown.
 */
class RequestCompletedNotification extends Notification implements ShouldQueue
{
    use Queueable;

    public function __construct(
        public readonly string $requestId,
        public readonly string $title,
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
            ->subject('All files received: '.$this->title)
            ->line('Your client has uploaded every file you asked for. You can review and download them now.')
            ->action('View request', config('app.web_url').'/requests/'.$this->requestId);
    }
}
