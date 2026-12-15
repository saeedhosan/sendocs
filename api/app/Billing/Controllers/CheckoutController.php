<?php

declare(strict_types=1);

namespace App\Billing\Controllers;

use App\Billing\Actions\StartCheckout;
use App\Billing\Plan;
use App\Billing\Requests\StartCheckoutRequest;
use App\Models\User;
use Illuminate\Http\JsonResponse;

final class CheckoutController
{
    public function __invoke(StartCheckoutRequest $request, StartCheckout $startCheckout): JsonResponse
    {
        /** @var User $owner */
        $owner = $request->user();

        $session = $startCheckout->handle($owner, Plan::from((string) $request->validated('plan')));

        return response()->json(['url' => $session->url]);
    }
}
