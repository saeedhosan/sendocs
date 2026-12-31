<?php

declare(strict_types=1);

namespace App\Mcp\Tools;

use App\Account\Actions\ShowUsage;
use App\Models\User;
use Illuminate\Support\Arr;
use Laravel\Mcp\Request;
use Laravel\Mcp\Response;
use Laravel\Mcp\ResponseFactory;
use Laravel\Mcp\Server\Attributes\Description;
use Laravel\Mcp\Server\Attributes\Name;
use Laravel\Mcp\Server\Tools\Annotations\IsReadOnly;

#[Name('account_get_usage')]
#[Description('View how much of the plan the signed-in owner has used: requests and storage, with the limits.')]
#[IsReadOnly]
class GetUsageTool extends AccountTool
{
    /**
     * Handle the tool request.
     */
    public function handle(Request $request, ShowUsage $usage): ResponseFactory
    {
        /** @var User $owner */
        $owner = $request->user();

        return Response::structured(Arr::except($usage->handle($owner), 'subscription'));
    }
}
