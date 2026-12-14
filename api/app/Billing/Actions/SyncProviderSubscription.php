<?php

declare(strict_types=1);

namespace App\Billing\Actions;

use App\Billing\Data\ProviderSubscription;
use App\Billing\Plan;
use App\Billing\SubscriptionStatus;
use App\Models\Subscription;
use App\Models\User;
use Carbon\CarbonInterface;
use Illuminate\Support\Facades\DB;
use RuntimeException;

/**
 * Applies the provider's current subscription state to the owner. Because the
 * state is read back from the provider, applying it again, or out of event
 * order, converges on the same result.
 */
final readonly class SyncProviderSubscription
{
    public function handle(string $provider, ProviderSubscription $remote): void
    {
        $subscriptionId = $this->findLocal($provider, $remote)?->getKey();

        if ($subscriptionId === null) {
            // No owner, for example after account deletion: nothing to apply.
            return;
        }

        DB::transaction(function () use ($provider, $remote, $subscriptionId): void {
            $local = Subscription::query()->whereKey($subscriptionId)->firstOrFail();

            // Lock order matches request creation: owner first, then subscription.
            $owner = User::query()->whereKey($local->user_id)->lockForUpdate()->firstOrFail();
            $local = Subscription::query()->whereKey($subscriptionId)->lockForUpdate()->firstOrFail();

            $isCurrent = $local->provider_subscription_id === null
                || $local->provider_subscription_id       === $remote->id;

            match ($remote->status) {
                ProviderSubscription::STATUS_ACTIVE,
                ProviderSubscription::STATUS_PAST_DUE => $this->applyPaid($provider, $owner, $local, $remote),
                ProviderSubscription::STATUS_ENDED    => $isCurrent ? $this->moveToFree($owner, $local) : null,
                default                               => null,
            };
        });
    }

    private function findLocal(string $provider, ProviderSubscription $remote): ?Subscription
    {
        return Subscription::query()
            ->where('provider', $provider)
            ->where('provider_subscription_id', $remote->id)
            ->first()
            ?? Subscription::query()
                ->where('provider', $provider)
                ->where('provider_customer_id', $remote->customerId)
                ->first()
            ?? ($remote->userId === null ? null : Subscription::query()->where('user_id', $remote->userId)->first());
    }

    private function applyPaid(string $provider, User $owner, Subscription $local, ProviderSubscription $remote): void
    {
        if (! $remote->plan instanceof Plan) {
            // Leave the event failed so it is retried and alerted on.
            throw new RuntimeException("Subscription {$remote->id} has a price that matches no plan.");
        }

        $status = match (true) {
            // A dispute suspends paid access until it is resolved.
            $local->status  === SubscriptionStatus::Disputed          => SubscriptionStatus::Disputed,
            $remote->status === ProviderSubscription::STATUS_PAST_DUE => SubscriptionStatus::PastDue,
            $remote->cancelAtPeriodEnd                                => SubscriptionStatus::Canceling,
            default                                                   => SubscriptionStatus::Active,
        };

        $startsNewPeriod = $local->provider_subscription_id  !== $remote->id
            || $local->current_period_start?->getTimestamp() !== $remote->currentPeriodStart?->getTimestamp();

        $local->forceFill([
            'provider'                 => $provider,
            'provider_customer_id'     => $remote->customerId,
            'provider_subscription_id' => $remote->id,
            'status'                   => $status,
            'current_period_start'     => $remote->currentPeriodStart,
            'current_period_end'       => $remote->currentPeriodEnd,
            'cancel_at_period_end'     => $remote->cancelAtPeriodEnd,
            ...$this->paymentState($local, $remote),
            // Paid quota resets each period; an upgrade keeps its period and usage.
            'requests_used' => $startsNewPeriod ? 0 : $local->requests_used,
        ])->save();

        $owner->forceFill(['plan' => $remote->plan->value])->save();
    }

    /**
     * The grace period starts at the first failed renewal and is kept through
     * later retries; a paid invoice clears it.
     *
     * @return array{retry_count: int, grace_period_ends_at: CarbonInterface|null}
     */
    private function paymentState(Subscription $local, ProviderSubscription $remote): array
    {
        if ($remote->status !== ProviderSubscription::STATUS_PAST_DUE) {
            return ['retry_count' => 0, 'grace_period_ends_at' => null];
        }

        return [
            // The first attempt is the renewal itself; later ones are retries.
            'retry_count'          => max(0, $remote->failedPaymentAttempts - 1),
            'grace_period_ends_at' => $local->grace_period_ends_at ?? now()->addDays(Subscription::GRACE_PERIOD_DAYS),
        ];
    }

    private function moveToFree(User $owner, Subscription $local): void
    {
        // Existing requests and files are kept; only entitlements change.
        $local->forceFill([
            'provider_subscription_id' => null,
            'status'                   => SubscriptionStatus::Free,
            'requests_used'            => 0,
            'current_period_start'     => null,
            'current_period_end'       => null,
            'cancel_at_period_end'     => false,
            'retry_count'              => 0,
            'grace_period_ends_at'     => null,
        ])->save();

        $owner->forceFill(['plan' => User::PLAN_FREE])->save();
    }
}
