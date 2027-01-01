<?php

declare(strict_types=1);

namespace App\Auth\Notifications;

use Illuminate\Bus\Queueable;
use Illuminate\Contracts\Queue\ShouldQueue;
use Illuminate\Notifications\Messages\MailMessage;
use Illuminate\Notifications\Notification;

/**
 * Tells an owner that their account now has a password.
 */
class PasswordCreatedNotification extends Notification implements ShouldQueue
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
            ->subject('A password was created')
            ->line('A password was just created for your '.config('app.name').' account, and every other device was signed out. You can now sign in with Google or with your email and password.')
            ->line('If you did this, there is nothing else to do.')
            ->line('If this was not you, reset your password now to take your account back.')
            ->action('Reset password', config('app.web_url').'/forgot-password');
    }
}
