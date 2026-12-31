<?php

declare(strict_types=1);

namespace App\Mcp\Tools;

use App\Billing\Plan;
use App\DocumentRequests\Actions\UpdateRequest;
use App\DocumentRequests\Requests\CreateRequest as CreateRequestInput;
use App\Exceptions\ApiException;
use App\Mcp\Tools\Concerns\DescribesRequest;
use Illuminate\Contracts\JsonSchema\JsonSchema;
use Illuminate\JsonSchema\Types\Type;
use Laravel\Mcp\Request;
use Laravel\Mcp\Response;
use Laravel\Mcp\ResponseFactory;
use Laravel\Mcp\Server\Attributes\Description;
use Laravel\Mcp\Server\Attributes\Name;
use Laravel\Mcp\Server\Tools\Annotations\IsDestructive;
use Laravel\Mcp\Server\Tools\Annotations\IsReadOnly;

#[Name('requests_update')]
#[Description('Rename a document request, its items, or both. An item that already has a file cannot be renamed, and items cannot be added or removed. If the client link was already opened, the call is refused with a warning; pass it on to the owner. The client sees the new names under the same link.')]
#[IsReadOnly(false)]
#[IsDestructive]
class UpdateRequestTool extends WriteTool
{
    use DescribesRequest;

    /**
     * Handle the tool request.
     */
    public function handle(Request $request, UpdateRequest $update): Response|ResponseFactory
    {
        $input = $request->merge(CreateRequestInput::normalize($request->all()))->validate([
            'requestId'     => ['required', 'uuid'],
            'title'         => ['required_without:items', 'string', 'min:1', 'max:200'],
            'items'         => ['sometimes', 'array', 'min:1', 'max:'.Plan::Max->itemsPerRequestLimit()],
            'items.*'       => ['required', 'array'],
            'items.*.id'    => ['required', 'uuid', 'distinct'],
            'items.*.label' => ['required', 'string', 'min:1', 'max:200'],
            'evenIfOpened'  => ['sometimes', 'boolean'],
        ]);

        try {
            return $this->describe($update->handle(
                $request->user(),
                $input['requestId'],
                $input,
                (bool) ($input['evenIfOpened'] ?? false),
            ));
        } catch (ApiException $apiException) {
            return Response::error($apiException->getMessage());
        }
    }

    /**
     * Get the tool's input schema.
     *
     * @return array<string, Type>
     */
    public function schema(JsonSchema $schema): array
    {
        return [
            'requestId' => $schema->string()->required()->description('The id of a request, from requests_list.'),
            'title'     => $schema->string()->min(1)->max(200)->description('The new title. Leave out to keep it.'),
            'items'     => $schema->array()->min(1)
                ->items($schema->object([
                    'id'    => $schema->string()->required()->description('The id of an item, from requests_get.'),
                    'label' => $schema->string()->min(1)->max(200)->required()->description('The new name.'),
                ]))
                ->description('Only the items to rename. Leave out to keep them all.'),
            'evenIfOpened' => $schema->boolean()
                ->description('Set to true only after the owner was warned that the client link was already opened, and still wants the change.'),
        ];
    }
}
