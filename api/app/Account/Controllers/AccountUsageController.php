<?php

declare(strict_types=1);

namespace App\Account\Controllers;

use App\Billing\Services\RequestQuota;
use App\Billing\Services\StorageUsage;
use App\Billing\SubscriptionStatus;
use App\Models\User;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;

final class AccountUsageController
{
    public function __invoke(
        Request $request,
        RequestQuota $quota,
        StorageUsage $storage,
    ): JsonResponse {
        /** @var User $user */
        $user         = $request->user();
        $plan         = $user->effectivePlan();
        $subscription = $user->planSubscription();
        $status       = SubscriptionStatus::of($subscription);
        $canceling    = $status !== SubscriptionStatus::Free && $subscription?->onGracePeriod() === true;
        $requests     = $quota->usage($user);

        return response()->json([
            'plan'     => $plan->value,
            'requests' => [
                'used'      => $requests['used'],
                'limit'     => $requests['limit'],
                'remaining' => $requests['remaining'],
                'resetsAt'  => $requests['resetsAt']?->toIso8601String(),
            ],
            'storage' => [
                'usedBytes'  => $storage->usedBytes($user),
                'limitBytes' => $plan->storageLimitBytes(),
            ],
            'itemsPerRequestLimit' => $plan->itemsPerRequestLimit(),
            'maxFileSizeBytes'     => $plan->maxFileSizeBytes(),
            'subscription'         => [
                // The plan paid for; `plan` above is what applies right now.
                'plan'              => $user->subscribedPlan()->value,
                'status'            => $status->value,
                'cancelAtPeriodEnd' => $canceling,
                'currentPeriodEnd'  => match (true) {
                    $status === SubscriptionStatus::Free => null,
                    $canceling                           => $subscription->ends_at?->toIso8601String(),
                    default                              => $subscription?->current_period_end?->toIso8601String(),
                },
            ],
        ]);
    }
}
