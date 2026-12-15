<?php

declare(strict_types=1);

use App\Billing\Plan;
use App\Billing\SubscriptionStatus;
use App\Models\User;

test('an owner without a subscription is on Free', function (): void {
    $owner = User::factory()->create();

    expect($owner->planSubscription())->toBeNull()
        ->and($owner->effectivePlan())->toBe(Plan::Free)
        ->and(SubscriptionStatus::of(null))->toBe(SubscriptionStatus::Free);
});

test('the plan follows the Stripe price of the subscription', function (): void {
    $pro = User::factory()->create();
    $max = User::factory()->create();
    subscribe($pro, Plan::Pro);
    subscribe($max, Plan::Max);

    expect($pro->effectivePlan())->toBe(Plan::Pro)
        ->and($max->effectivePlan())->toBe(Plan::Max);
});

test('maps each subscription state to the owner-facing status', function (array $attributes, SubscriptionStatus $status, Plan $plan): void {
    $owner = User::factory()->create();
    subscribe($owner, Plan::Max, $attributes);

    expect(SubscriptionStatus::of($owner->planSubscription()))->toBe($status)
        ->and($owner->effectivePlan())->toBe($plan);
})->with([
    'active'        => [[], SubscriptionStatus::Active, Plan::Max],
    'past due'      => [['stripe_status' => 'past_due'], SubscriptionStatus::PastDue, Plan::Max],
    'canceling'     => [['ends_at' => now()->addWeek()], SubscriptionStatus::Canceling, Plan::Max],
    'disputed'      => [['disputed_at' => now()], SubscriptionStatus::Disputed, Plan::Free],
    'ended'         => [['stripe_status' => 'canceled', 'ends_at' => now()->subMinute()], SubscriptionStatus::Free, Plan::Free],
    'unpaid'        => [['stripe_status' => 'unpaid'], SubscriptionStatus::Free, Plan::Free],
    'incomplete'    => [['stripe_status' => 'incomplete'], SubscriptionStatus::Free, Plan::Free],
    'unknown price' => [['stripe_price' => 'price_other'], SubscriptionStatus::Free, Plan::Free],
]);

test('only the default subscription carries the plan', function (): void {
    $owner = User::factory()->create();
    subscribe($owner, Plan::Max, ['type' => 'add-on']);

    expect($owner->effectivePlan())->toBe(Plan::Free);
});

test('stripe ids and payment details stay out of serialized users', function (): void {
    $owner = User::factory()->create();
    $owner->forceFill(['stripe_id' => 'cus_1', 'pm_type' => 'visa', 'pm_last_four' => '4242'])->save();

    expect($owner->fresh()->toArray())->not->toHaveKeys(['stripe_id', 'pm_type', 'pm_last_four', 'trial_ends_at', 'free_requests_used']);
});
