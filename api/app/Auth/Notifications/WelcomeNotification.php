<?php

declare(strict_types=1);

namespace App\Auth\Notifications;

use Illuminate\Bus\Queueable;
use Illuminate\Contracts\Queue\ShouldQueue;
use Illuminate\Notifications\Messages\MailMessage;
use Illuminate\Notifications\Notification;

/**
 * The one email a new owner receives after signing up.
 *
 * It carries the verification link when the address still needs one. It never
 * repeats the name typed at registration, so the form cannot be used to send
 * chosen text to someone else's inbox.
 */
class WelcomeNotification extends Notification implements ShouldQueue
{
    use Queueable;

    /**
     * Create a new notification instance.
     *
     * The token is null when the address is already verified, as it is after a
     * Google sign-up.
     */
    public function __construct(private readonly ?string $verificationToken = null) {}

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

        $message = (new MailMessage)
            ->subject('Welcome to '.$appName)
            ->line('Your '.$appName.' account is ready. Create a request, share its link, and your client can upload each file without an account.');

        if ($this->verificationToken === null) {
            return $message->action('Create your first request', config('app.web_url').'/requests/new');
        }

        return $message
            ->line('Please confirm your email address to finish setting up your account.')
            ->action('Verify email address', config('app.web_url').'/verify-email?token='.$this->verificationToken)
            ->line('The link expires in '.config('auth.account_token_lifetime_minutes').' minutes and can only be used once. You can send a new one from your dashboard.')
            ->line('If you did not create this account, you can ignore this email.');
    }
}
