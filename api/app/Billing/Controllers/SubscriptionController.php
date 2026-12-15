<?php

declare(strict_types=1);

namespace App\Billing\Controllers;

use App\Billing\Actions\ChangePlan;
use App\Billing\Actions\ScheduleCancellation;
use App\Billing\Plan;
use App\Billing\Requests\ChangePlanRequest;
use App\Models\User;
use Illuminate\Http\Request;
use Illuminate\Http\Response;

final class SubscriptionController
{
    public function changePlan(ChangePlanRequest $request, ChangePlan $change): Response
    {
        /** @var User $owner */
        $owner = $request->user();

        $change->handle($owner, Plan::from((string) $request->validated('plan')));

        return response()->noContent();
    }

    public function cancel(Request $request, ScheduleCancellation $schedule): Response
    {
        /** @var User $owner */
        $owner = $request->user();

        $schedule->handle($owner, cancel: true);

        return response()->noContent();
    }

    public function resume(Request $request, ScheduleCancellation $schedule): Response
    {
        /** @var User $owner */
        $owner = $request->user();

        $schedule->handle($owner, cancel: false);

        return response()->noContent();
    }
}
