<?php

declare(strict_types=1);

namespace App\Billing\Notifications;

use App\Billing\Plan;
use Illuminate\Bus\Queueable;
use Illuminate\Contracts\Queue\ShouldQueue;
use Illuminate\Notifications\Messages\MailMessage;
use Illuminate\Notifications\Notification;

/**
 * Tells an owner that their subscription ended and the Free limits apply.
 */
class PlanEndedNotification extends Notification implements ShouldQueue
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
            ->subject('Your account is now on the Free plan')
            ->line('Your paid '.config('app.name').' subscription has ended. The Free plan includes:')
            ->lines(Plan::Free->limitSummary())
            ->line('Your existing requests and files stay as they are. New requests and uploads follow the Free limits.')
            ->action('View billing', config('app.web_url').'/account/billing');
    }
}
