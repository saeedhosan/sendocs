<?php

declare(strict_types=1);

namespace App\Mcp\Tools;

use App\Contact\ContactTopic;
use Laravel\Mcp\Response;
use Laravel\Mcp\ResponseFactory;
use Laravel\Mcp\Server\Attributes\Description;
use Laravel\Mcp\Server\Attributes\Name;
use Laravel\Mcp\Server\Tool;
use Laravel\Mcp\Server\Tools\Annotations\IsReadOnly;

#[Name('system_get_contact')]
#[Description('How the owner can reach the Sendocs team.')]
#[IsReadOnly]
class GetContactTool extends Tool
{
    /**
     * Handle the tool request.
     */
    public function handle(): ResponseFactory
    {
        return Response::structured([
            'contactPage' => config('app.web_url').'/contact',
            'topics'      => array_column(ContactTopic::cases(), 'value'),
            'replyTime'   => '1 to 2 business days',
        ]);
    }
}
