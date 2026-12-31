<?php

declare(strict_types=1);

namespace App\Mcp\Tools;

use App\DocumentRequests\Actions\RevokeRequest;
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
use Laravel\Mcp\Server\Tools\Annotations\IsIdempotent;
use Laravel\Mcp\Server\Tools\Annotations\IsReadOnly;

#[Name('requests_revoke')]
#[Description('Turn off the client link of a document request, so the client can no longer open it or upload files. This cannot be undone. The request and its uploaded files are kept.')]
#[IsReadOnly(false)]
#[IsDestructive]
#[IsIdempotent]
class RevokeRequestTool extends WriteTool
{
    use DescribesRequest;

    /**
     * Handle the tool request.
     */
    public function handle(Request $request, RevokeRequest $revoke): Response|ResponseFactory
    {
        $input = $request->validate(['requestId' => ['required', 'uuid']]);

        try {
            return $this->describe($revoke->handle($request->user(), $input['requestId']));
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
        ];
    }
}
