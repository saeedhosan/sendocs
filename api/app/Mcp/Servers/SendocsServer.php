<?php

declare(strict_types=1);

namespace App\Mcp\Servers;

use App\Mcp\Tools\CreateRequestTool;
use App\Mcp\Tools\DeleteFileTool;
use App\Mcp\Tools\DeleteRequestTool;
use App\Mcp\Tools\GetAboutTool;
use App\Mcp\Tools\GetBillingTool;
use App\Mcp\Tools\GetContactTool;
use App\Mcp\Tools\GetFileTool;
use App\Mcp\Tools\GetProfileTool;
use App\Mcp\Tools\GetRequestTool;
use App\Mcp\Tools\GetUsageTool;
use App\Mcp\Tools\ListFilesTool;
use App\Mcp\Tools\ListInvoicesTool;
use App\Mcp\Tools\ListRequestsTool;
use App\Mcp\Tools\RevokeRequestTool;
use App\Mcp\Tools\SearchHelpTool;
use App\Mcp\Tools\SendMessageTool;
use App\Mcp\Tools\UpdateRequestTool;
use Laravel\Mcp\Server;
use Laravel\Mcp\Server\Attributes\Instructions;
use Laravel\Mcp\Server\Attributes\Name;
use Laravel\Mcp\Server\Attributes\Version;

/**
 * The MCP server external AI apps connect to on an owner's behalf.
 *
 * Tools that change data need the write scope, reading a file the files scope, and the account tools the account scope; see docs/ai.md.
 */
#[Name('Sendocs')]
#[Version('1.0.0')]
#[Instructions('Sendocs collects documents from clients through document requests. Access is limited to the signed-in owner. Tools that change data, read files, or show the account are available only if the owner allowed it when connecting.')]
class SendocsServer extends Server
{
    /** All tools fit on one page, because some apps read only the first. */
    public int $defaultPaginationLength = 50;

    protected array $tools = [
        ListRequestsTool::class,
        GetRequestTool::class,
        CreateRequestTool::class,
        UpdateRequestTool::class,
        RevokeRequestTool::class,
        DeleteRequestTool::class,
        ListFilesTool::class,
        GetFileTool::class,
        DeleteFileTool::class,
        GetProfileTool::class,
        GetBillingTool::class,
        GetUsageTool::class,
        ListInvoicesTool::class,
        GetAboutTool::class,
        SearchHelpTool::class,
        GetContactTool::class,
        SendMessageTool::class,
    ];
}
