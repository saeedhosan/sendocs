<?php

declare(strict_types=1);

namespace App\Mcp\Tools;

use App\Models\User;
use Laravel\Mcp\Request;
use Laravel\Mcp\Server\Tool;

/**
 * A tool that changes the owner's data. An app without the write scope does not
 * see it, and cannot call it.
 */
abstract class WriteTool extends Tool
{
    public const string SCOPE = 'mcp:write';

    /**
     * Whether the tool exists for this token.
     */
    public function shouldRegister(Request $request): bool
    {
        $owner = $request->user();

        return $owner instanceof User && $owner->tokenCan(self::SCOPE);
    }
}
