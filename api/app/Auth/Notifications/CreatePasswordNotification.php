<?php

declare(strict_types=1);

namespace App\Auth\Notifications;

use Illuminate\Bus\Queueable;
use Illuminate\Contracts\Queue\ShouldQueue;
use Illuminate\Notifications\Messages\MailMessage;
use Illuminate\Notifications\Notification;

/**
 * Carries the single-use link that lets an owner without a password create one.
 */
class CreatePasswordNotification extends Notification implements ShouldQueue
{
    use Queueable;

    /**
     * Create a new notification instance.
     *
     * The raw token is passed in and never stored, so it cannot be recovered
     * from the queued job later.
     */
    public function __construct(private readonly string $token) {}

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
        $url = config('app.web_url').'/reset-password?token='.$this->token;

        return (new MailMessage)
            ->subject('Create your password')
            ->line('Use the link below to create a password for your account. You can keep signing in with Google as well.')
            ->action('Create password', $url)
            ->line('The link expires in '.config('auth.account_token_lifetime_minutes').' minutes and can only be used once.')
            ->line('If you did not ask for this, you can ignore the email and your account stays as it is.');
    }
}
