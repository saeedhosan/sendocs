<?php

declare(strict_types=1);

namespace App\Billing\Notifications;

use App\Billing\Plan;
use Illuminate\Bus\Queueable;
use Illuminate\Contracts\Queue\ShouldQueue;
use Illuminate\Notifications\Messages\MailMessage;
use Illuminate\Notifications\Notification;

/**
 * Tells an owner which paid plan now applies, after an upgrade or a downgrade.
 */
class PlanChangedNotification extends Notification implements ShouldQueue
{
    use Queueable;

    public function __construct(public readonly Plan $plan) {}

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
        $name = ucfirst($this->plan->value);

        return (new MailMessage)
            ->subject('You are now on the '.$name.' plan')
            ->line('Your '.config('app.name').' plan is now '.$name.'. It includes:')
            ->lines($this->plan->limitSummary())
            ->line('Your existing requests and files stay as they are.')
            ->action('View billing', config('app.web_url').'/account/billing');
    }
}
