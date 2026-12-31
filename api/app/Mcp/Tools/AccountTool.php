<?php

declare(strict_types=1);

namespace App\Mcp\Tools;

use App\Models\User;
use Laravel\Mcp\Request;
use Laravel\Mcp\Server\Tool;

/**
 * A read-only tool about the owner's account. An app without the account scope
 * does not see it, and cannot call it.
 */
abstract class AccountTool extends Tool
{
    public const string SCOPE = 'mcp:account';

    /**
     * Whether the tool exists for this token.
     */
    public function shouldRegister(Request $request): bool
    {
        $owner = $request->user();

        return $owner instanceof User && $owner->tokenCan(self::SCOPE);
    }
}
