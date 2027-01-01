<?php

declare(strict_types=1);

namespace App\Auth\Notifications;

use Illuminate\Bus\Queueable;
use Illuminate\Contracts\Queue\ShouldQueue;
use Illuminate\Notifications\Messages\MailMessage;
use Illuminate\Notifications\Notification;

/**
 * The email that carries the single-use link for deleting an account.
 */
class ConfirmAccountDeletionNotification extends Notification implements ShouldQueue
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
        $url = config('app.web_url').'/settings/delete?token='.$this->token;

        return (new MailMessage)
            ->subject('Confirm your account deletion')
            ->line('You asked to delete your '.config('app.name').' account. Open the link below to review what will be deleted. Nothing is deleted until you confirm on that page.')
            ->action('Review and delete', $url)
            ->line('The link expires in '.config('auth.account_token_lifetime_minutes').' minutes and can only be used once.')
            ->line('If you did not ask for this, you can ignore the email and your account stays as it is.');
    }
}
