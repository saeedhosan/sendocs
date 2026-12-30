<?php

declare(strict_types=1);

namespace App\Mcp\Servers;

use App\Mcp\Tools\GetRequestTool;
use App\Mcp\Tools\ListRequestsTool;
use Laravel\Mcp\Server;
use Laravel\Mcp\Server\Attributes\Instructions;
use Laravel\Mcp\Server\Attributes\Name;
use Laravel\Mcp\Server\Attributes\Version;

/**
 * The MCP server external AI apps connect to on an owner's behalf.
 *
 * Tools stay read-only until a server-enforced confirmation step exists; see
 * docs/ai.md.
 */
#[Name('Sendocs')]
#[Version('1.0.0')]
#[Instructions('Sendocs collects documents from clients through document requests. Access is read-only and limited to the signed-in owner.')]
class SendocsServer extends Server
{
    protected array $tools = [
        ListRequestsTool::class,
        GetRequestTool::class,
    ];
}
