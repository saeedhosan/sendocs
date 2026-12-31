<?php

declare(strict_types=1);

namespace App\Mcp\Tools;

use App\DocumentRequests\Actions\CreateRequest;
use App\DocumentRequests\Requests\CreateRequest as CreateRequestInput;
use App\DocumentRequests\Resources\CreatedRequestResource;
use App\DocumentRequests\Services\MagicLinkService;
use App\Exceptions\ApiException;
use Illuminate\Contracts\JsonSchema\JsonSchema;
use Illuminate\JsonSchema\Types\Type;
use Laravel\Mcp\Request;
use Laravel\Mcp\Response;
use Laravel\Mcp\ResponseFactory;
use Laravel\Mcp\Server\Attributes\Description;
use Laravel\Mcp\Server\Attributes\Name;
use Laravel\Mcp\Server\Tools\Annotations\IsDestructive;
use Laravel\Mcp\Server\Tools\Annotations\IsReadOnly;

#[Name('requests_create')]
#[Description('Create a document request and get the private link to share with the client. The link is shown only this once, so always give it to the owner. Each request uses one of the creations in the plan, and deleting it does not give that back.')]
#[IsReadOnly(false)]
#[IsDestructive(false)]
class CreateRequestTool extends WriteTool
{
    /**
     * Handle the tool request.
     */
    public function handle(Request $request, CreateRequest $create, MagicLinkService $links): Response|ResponseFactory
    {
        $owner = $request->user();
        $input = $request->merge(CreateRequestInput::normalize($request->all()))
            ->validate(CreateRequestInput::rulesFor($owner->effectivePlan()));

        try {
            $created = $create->handle($owner, $input);
        } catch (ApiException $apiException) {
            return Response::error($apiException->getMessage());
        }

        return Response::structured(CreatedRequestResource::make([
            'request' => $created['request'],
            'url'     => $links->link($created['token']),
        ])->resolve());
    }

    /**
     * Get the tool's input schema.
     *
     * @return array<string, Type>
     */
    public function schema(JsonSchema $schema): array
    {
        return [
            'title' => $schema->string()->min(1)->max(200)->required()->description('What the request is for. The client sees it.'),
            'items' => $schema->array()->min(1)->required()
                ->items($schema->object([
                    'label' => $schema->string()->min(1)->max(200)->required()->description('The name of the document.'),
                ]))
                ->description('The documents to ask for, in order. The client uploads one file for each.'),
            'expiresInDays' => $schema->integer()->min(1)->max(MagicLinkService::MAX_DAYS)
                ->description('How many days the link works. Default '.MagicLinkService::DEFAULT_DAYS.'.'),
        ];
    }
}
