<?php

declare(strict_types=1);

use App\Billing\Notifications\PlanCancellationScheduledNotification;
use App\Billing\Notifications\PlanChangedNotification;
use App\Billing\Notifications\PlanEndedNotification;
use App\Billing\Plan;
use App\Models\User;
use Illuminate\Support\Facades\Notification;

beforeEach(function (): void {
    Notification::fake();

    $this->owner = User::factory()->create(['email' => 'ada@example.com']);
    $this->owner->forceFill(['stripe_id' => 'cus_1'])->save();
});

/** Assert that the owner was told which plan now applies. */
function assertPlanChangeSent(Plan $plan): void
{
    Notification::assertSentOnDemand(
        PlanChangedNotification::class,
        fn (PlanChangedNotification $sent, array $channels, object $to): bool => $sent->plan === $plan
            && $to->routes['mail']                                                           === 'ada@example.com',
    );
}

test('a paid checkout is announced once across repeated deliveries', function (): void {
    $object = stripeSubscriptionObject('sub_1', 'cus_1');

    postSubscriptionEvent('customer.subscription.created', $object)->assertOk();
    postSubscriptionEvent('customer.subscription.created', $object)->assertOk();
    postSubscriptionEvent('customer.subscription.updated', $object)->assertOk();

    Notification::assertCount(1);
    assertPlanChangeSent(Plan::Pro);
});

test('switching plans is announced with the new limits', function (Plan $from, Plan $to, string $limit): void {
    subscribe($this->owner, $from, ['stripe_id' => 'sub_1', 'announced_price' => 'price_'.$from->value]);
    $object = stripeSubscriptionObject('sub_1', 'cus_1', 'price_'.$to->value);

    postSubscriptionEvent('customer.subscription.updated', $object)->assertOk();
    postSubscriptionEvent('customer.subscription.updated', $object)->assertOk();

    Notification::assertCount(1);
    assertPlanChangeSent($to);

    expect((new PlanChangedNotification($to))->toMail($this->owner)->render()->toHtml())->toContain($limit);
})->with([
    'upgrade'   => [Plan::Pro, Plan::Max, '100 new requests per billing period'],
    'downgrade' => [Plan::Max, Plan::Pro, '25 new requests per billing period'],
]);

test('a renewal or a failed payment sends nothing', function (): void {
    subscribe($this->owner, Plan::Pro, ['stripe_id' => 'sub_1', 'announced_price' => 'price_pro']);

    postSubscriptionEvent('customer.subscription.updated', stripeSubscriptionObject('sub_1', 'cus_1', periodStart: now()->getTimestamp()))->assertOk();
    postSubscriptionEvent('customer.subscription.updated', stripeSubscriptionObject('sub_1', 'cus_1', overrides: ['status' => 'past_due']))->assertOk();

    Notification::assertNothingSent();
});

test('each scheduled cancellation is announced once with its end date', function (): void {
    $endsAt = now()->addDays(10)->startOfSecond();
    subscribe($this->owner, Plan::Pro, ['stripe_id' => 'sub_1', 'announced_price' => 'price_pro']);
    $canceling = stripeSubscriptionObject('sub_1', 'cus_1', overrides: ['cancel_at' => $endsAt->getTimestamp()]);

    postSubscriptionEvent('customer.subscription.updated', $canceling)->assertOk();
    postSubscriptionEvent('customer.subscription.updated', $canceling)->assertOk();

    Notification::assertCount(1);
    Notification::assertSentOnDemand(
        PlanCancellationScheduledNotification::class,
        fn (PlanCancellationScheduledNotification $sent): bool => $sent->toMail($this->owner)->subject
            === 'Your Pro plan ends on '.$endsAt->format('F j, Y'),
    );

    // Resuming is silent, and cancelling again is a new change.
    postSubscriptionEvent('customer.subscription.updated', stripeSubscriptionObject('sub_1', 'cus_1'))->assertOk();
    Notification::assertCount(1);

    postSubscriptionEvent('customer.subscription.updated', $canceling)->assertOk();
    Notification::assertCount(2);
});

test('an ended subscription is announced once with the Free limits', function (): void {
    subscribe($this->owner, Plan::Max, ['stripe_id' => 'sub_1', 'announced_price' => 'price_max']);
    $object = stripeSubscriptionObject('sub_1', 'cus_1', 'price_max', ['status' => 'canceled', 'canceled_at' => now()->subMinute()->getTimestamp()]);

    postSubscriptionEvent('customer.subscription.updated', $object)->assertOk();
    postSubscriptionEvent('customer.subscription.deleted', $object)->assertOk();
    postSubscriptionEvent('customer.subscription.deleted', $object)->assertOk();

    Notification::assertCount(1);
    Notification::assertSentOnDemand(
        PlanEndedNotification::class,
        fn (PlanEndedNotification $sent): bool => str_contains($sent->toMail($this->owner)->render()->toHtml(), '5 requests in total'),
    );
});

test('a checkout that was never paid sends nothing', function (): void {
    postSubscriptionEvent('customer.subscription.created', stripeSubscriptionObject('sub_1', 'cus_1', overrides: ['status' => 'incomplete']))->assertOk();
    postSubscriptionEvent('customer.subscription.updated', stripeSubscriptionObject('sub_1', 'cus_1', overrides: ['status' => 'incomplete_expired']))->assertOk();

    Notification::assertNothingSent();
});

test('an older subscription ending sends nothing while a newer one is active', function (): void {
    subscribe($this->owner, Plan::Pro, ['stripe_id' => 'sub_old', 'announced_price' => 'price_pro', 'created_at' => now()->subMonths(2)]);
    subscribe($this->owner, Plan::Max, ['stripe_id' => 'sub_new', 'announced_price' => 'price_max']);

    postSubscriptionEvent('customer.subscription.deleted', stripeSubscriptionObject('sub_old', 'cus_1', overrides: ['status' => 'canceled']))->assertOk();

    Notification::assertNothingSent();
});
