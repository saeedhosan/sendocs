<?php

declare(strict_types=1);

namespace App\Billing\Controllers;

use App\Billing\Actions\OpenCustomerPortal;
use App\Models\User;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;

final class CustomerPortalController
{
    public function __invoke(Request $request, OpenCustomerPortal $portal): JsonResponse
    {
        /** @var User $owner */
        $owner = $request->user();

        return response()->json(['url' => $portal->handle($owner)]);
    }
}
