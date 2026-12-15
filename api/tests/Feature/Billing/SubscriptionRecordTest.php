<?php

declare(strict_types=1);

use App\Billing\Plan;
use App\Billing\SubscriptionStatus;
use App\Models\User;

test('creates one Free subscription record for every new user', function (): void {
    $owner = User::factory()->create();

    expect($owner->subscription()->count())->toBe(1)
        ->and($owner->subscription->status)->toBe(SubscriptionStatus::Free)
        ->and($owner->subscription->requests_used)->toBe(0);
});

test('the effective plan follows the user plan', function (): void {
    foreach ([User::PLAN_FREE => Plan::Free, User::PLAN_PRO => Plan::Pro, User::PLAN_MAX => Plan::Max] as $plan => $expected) {
        $owner = User::factory()->create();
        $owner->forceFill(['plan' => $plan])->save();
        $owner->subscription->forceFill(['status' => $plan === User::PLAN_FREE ? SubscriptionStatus::Free : SubscriptionStatus::Active])->save();

        expect($owner->fresh()->effectivePlan())->toBe($expected);
    }
});

test('a disputed paid subscription receives Free entitlements but keeps its plan', function (): void {
    $owner = User::factory()->create();
    $owner->forceFill(['plan' => User::PLAN_MAX])->save();
    $owner->subscription->forceFill(['status' => SubscriptionStatus::Disputed])->save();

    $owner = $owner->fresh();

    expect($owner->effectivePlan())->toBe(Plan::Free)
        ->and($owner->plan)->toBe(User::PLAN_MAX);
});

test('a failed renewal keeps paid entitlements until its grace period or retries run out', function (array $state, Plan $expected): void {
    $owner = User::factory()->create();
    $owner->forceFill(['plan' => User::PLAN_PRO])->save();
    $owner->subscription->forceFill(['status' => SubscriptionStatus::PastDue, ...$state])->save();

    expect($owner->fresh()->effectivePlan())->toBe($expected);
})->with([
    'in grace'        => [fn (): array => ['grace_period_ends_at' => now()->addDay(), 'retry_count' => 2], Plan::Pro],
    'grace ended'     => [fn (): array => ['grace_period_ends_at' => now()->subMinute(), 'retry_count' => 1], Plan::Free],
    'retries used up' => [fn (): array => ['grace_period_ends_at' => now()->addDay(), 'retry_count' => 3], Plan::Free],
]);
