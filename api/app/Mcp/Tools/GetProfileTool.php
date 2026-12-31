<?php

declare(strict_types=1);

namespace App\Mcp\Tools;

use App\Models\User;
use Laravel\Mcp\Request;
use Laravel\Mcp\Response;
use Laravel\Mcp\ResponseFactory;
use Laravel\Mcp\Server\Attributes\Description;
use Laravel\Mcp\Server\Attributes\Name;
use Laravel\Mcp\Server\Tools\Annotations\IsReadOnly;

#[Name('account_get_profile')]
#[Description("View the signed-in owner's name, email address, and when the account was created.")]
#[IsReadOnly]
class GetProfileTool extends AccountTool
{
    /**
     * Handle the tool request.
     */
    public function handle(Request $request): ResponseFactory
    {
        /** @var User $owner */
        $owner = $request->user();

        return Response::structured([
            'name'          => $owner->name,
            'email'         => $owner->email,
            'emailVerified' => $owner->hasVerifiedEmail(),
            'createdAt'     => $owner->created_at?->toIso8601String(),
        ]);
    }
}
