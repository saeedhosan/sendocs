<?php

declare(strict_types=1);

namespace App\Account\Controllers;

use App\Account\Actions\ShowUsage;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;

final class AccountUsageController
{
    public function __invoke(Request $request, ShowUsage $usage): JsonResponse
    {
        return response()->json($usage->handle($request->user()));
    }
}
