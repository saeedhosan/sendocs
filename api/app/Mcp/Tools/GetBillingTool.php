<?php

declare(strict_types=1);

namespace App\Mcp\Tools;

use App\Account\Actions\ShowUsage;
use App\Models\User;
use Laravel\Mcp\Request;
use Laravel\Mcp\Response;
use Laravel\Mcp\ResponseFactory;
use Laravel\Mcp\Server\Attributes\Description;
use Laravel\Mcp\Server\Attributes\Name;
use Laravel\Mcp\Server\Tools\Annotations\IsReadOnly;

#[Name('account_get_billing')]
#[Description("View the signed-in owner's plan and subscription: its status, and when it renews or ends. Payment details are not included, and nothing can be changed.")]
#[IsReadOnly]
class GetBillingTool extends AccountTool
{
    /**
     * Handle the tool request.
     */
    public function handle(Request $request, ShowUsage $usage): ResponseFactory
    {
        /** @var User $owner */
        $owner = $request->user();

        return Response::structured($usage->handle($owner)['subscription']);
    }
}
