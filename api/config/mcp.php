<?php

declare(strict_types=1);

return [

    /*
    |--------------------------------------------------------------------------
    | MCP Server
    |--------------------------------------------------------------------------
    |
    | Whether external MCP clients may reach /mcp. While this is off, every MCP
    | route answers 404. Laravel MCP's own defaults apply to all other options.
    |
    */

    'enabled' => (bool) env('MCP_ENABLED', false),

    /*
    |--------------------------------------------------------------------------
    | Redirect URIs
    |--------------------------------------------------------------------------
    |
    | Where a registered app may receive its authorization code: any HTTPS
    | address, this computer over HTTP, or a listed desktop app's own scheme.
    |
    */

    'redirect_domains' => ['https://', 'http://localhost'],

    'custom_schemes' => ['cursor', 'vscode'],

];
