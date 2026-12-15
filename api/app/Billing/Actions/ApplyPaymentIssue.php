<?php

declare(strict_types=1);

namespace App\Billing\Actions;

use App\Billing\Contracts\BillingProvider;
use App\Billing\Data\PaymentIssue;
use App\Billing\Data\ProviderSubscription;
use App\Billing\SubscriptionStatus;
use App\Models\Subscription;
use App\Models\User;
use Illuminate\Support\Facades\DB;

/**
 * Applies a dispute or full refund to the owner of the disputed payment.
 * An open dispute suspends paid entitlements; a won dispute restores them; a
 * lost dispute or a full refund ends the subscription at once.
 */
final readonly class ApplyPaymentIssue
{
    public function __construct(
        private BillingProvider $provider,
        private SyncProviderSubscription $sync,
    ) {}

    public function handle(PaymentIssue $issue): void
    {
        $local = Subscription::query()
            ->where('provider', $this->provider->name())
            ->where('provider_customer_id', $issue->customerId)
            ->first();

        if ($local === null) {
            return;
        }

        $remote = $local->provider_subscription_id === null
            ? null
            : $this->provider->retrieveSubscription($local->provider_subscription_id);

        if ($remote instanceof ProviderSubscription && $issue->endsSubscription()) {
            if ($remote->status !== ProviderSubscription::STATUS_ENDED) {
                $this->provider->cancelSubscriptionNow($remote->id);
            }

            // The provider now reports the subscription ended, so sync moves the owner to Free.
            $this->sync->handle($this->provider->name(), $this->provider->retrieveSubscription($remote->id));

            return;
        }

        DB::transaction(function () use ($issue, $local, $remote): void {
            // Lock order matches request creation: owner first, then subscription.
            User::query()->whereKey($local->user_id)->lockForUpdate()->firstOrFail();
            $locked = Subscription::query()->whereKey($local->getKey())->lockForUpdate()->firstOrFail();

            if ($issue->kind === PaymentIssue::DISPUTE_OPEN && $locked->status !== SubscriptionStatus::Free) {
                $locked->forceFill(['status' => SubscriptionStatus::Disputed])->save();
            }

            if ($issue->kind === PaymentIssue::DISPUTE_WON && $locked->status === SubscriptionStatus::Disputed) {
                // Lift the suspension, then let the provider's state decide the restored status.
                $locked->forceFill(['status' => SubscriptionStatus::Active])->save();

                if ($remote instanceof ProviderSubscription) {
                    $this->sync->handle($this->provider->name(), $remote);
                }
            }
        });
    }
}
