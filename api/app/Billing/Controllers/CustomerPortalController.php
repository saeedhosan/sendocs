<?php

declare(strict_types=1);

namespace App\Billing\Controllers;

use App\Billing\Actions\OpenCustomerPortal;
use App\Billing\Plan;
use App\Billing\Requests\OpenCustomerPortalRequest;
use App\Models\User;
use Illuminate\Http\JsonResponse;

final class CustomerPortalController
{
    public function __invoke(OpenCustomerPortalRequest $request, OpenCustomerPortal $portal): JsonResponse
    {
        /** @var User $owner */
        $owner = $request->user();

        $plan = $request->validated('plan');

        return response()->json(['url' => $portal->handle($owner, is_string($plan) ? Plan::from($plan) : null)]);
    }
}
