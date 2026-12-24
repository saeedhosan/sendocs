<?php

declare(strict_types=1);

namespace App\Auth\Notifications;

use Illuminate\Bus\Queueable;
use Illuminate\Contracts\Queue\ShouldQueue;
use Illuminate\Notifications\Messages\MailMessage;
use Illuminate\Notifications\Notification;

/**
 * Confirms that an account and its data were deleted.
 */
class AccountDeletedNotification extends Notification implements ShouldQueue
{
    use Queueable;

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
            ->subject('Your account was deleted')
            ->line('Your '.config('app.name').' account was deleted, together with its document requests and uploaded files. This cannot be undone.')
            ->line('If you did not do this, contact us right away.')
            ->action('Contact us', config('app.web_url').'/contact');
    }
}
