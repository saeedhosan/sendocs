<?php

declare(strict_types=1);

namespace App\Account\Controllers;

use App\Billing\Services\RequestQuota;
use App\Billing\Services\StorageUsage;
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
        $user = $request->user();
        $user->loadMissing('subscription');

        $plan         = $user->effectivePlan();
        $subscription = $user->subscription;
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
                'plan'              => $user->plan,
                'status'            => $subscription->status->value,
                'cancelAtPeriodEnd' => $subscription->cancel_at_period_end,
                'currentPeriodEnd'  => $subscription->current_period_end?->toIso8601String(),
                'gracePeriodEndsAt' => $subscription->grace_period_ends_at?->toIso8601String(),
            ],
        ]);
    }
}
