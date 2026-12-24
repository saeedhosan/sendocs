<?php

declare(strict_types=1);

namespace App\Billing\Notifications;

use App\Billing\Plan;
use Carbon\CarbonImmutable;
use Illuminate\Bus\Queueable;
use Illuminate\Contracts\Queue\ShouldQueue;
use Illuminate\Notifications\Messages\MailMessage;
use Illuminate\Notifications\Notification;

/**
 * Confirms a scheduled cancellation and the date paid access ends.
 */
class PlanCancellationScheduledNotification extends Notification implements ShouldQueue
{
    use Queueable;

    public function __construct(
        public readonly Plan $plan,
        public readonly CarbonImmutable $endsAt,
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
        $name = ucfirst($this->plan->value);
        $date = $this->endsAt->utc()->format('F j, Y');

        return (new MailMessage)
            ->subject('Your '.$name.' plan ends on '.$date)
            ->line('Your cancellation is confirmed. You keep the '.$name.' plan until '.$date.', and then your account moves to the Free plan.')
            ->line('Your existing requests and files stay as they are. You can resume the plan before that date.')
            ->action('View billing', config('app.web_url').'/account/billing');
    }
}
