<?php

declare(strict_types=1);

namespace App\Auth\Notifications;

use Illuminate\Bus\Queueable;
use Illuminate\Contracts\Queue\ShouldQueue;
use Illuminate\Notifications\Messages\MailMessage;
use Illuminate\Notifications\Notification;

/**
 * Tells an owner that a Google account can now sign in to their account.
 */
class GoogleConnectedNotification extends Notification implements ShouldQueue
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
            ->subject('Google sign-in was connected')
            ->line('A Google account was just connected to your '.config('app.name').' account. It can now be used to sign in, next to your email and password.')
            ->line('If you did this, there is nothing else to do.')
            ->line('If this was not you, reset your password and contact us right away.')
            ->action('Contact us', config('app.web_url').'/contact');
    }
}
