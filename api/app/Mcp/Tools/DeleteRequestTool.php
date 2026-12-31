<?php

declare(strict_types=1);

namespace App\Mcp\Tools;

use App\DocumentRequests\Actions\DeleteRequest;
use App\DocumentRequests\Actions\ShowRequest;
use App\Exceptions\ApiException;
use Illuminate\Contracts\JsonSchema\JsonSchema;
use Illuminate\JsonSchema\Types\Type;
use Laravel\Mcp\Request;
use Laravel\Mcp\Response;
use Laravel\Mcp\Server\Attributes\Description;
use Laravel\Mcp\Server\Attributes\Name;
use Laravel\Mcp\Server\Tools\Annotations\IsDestructive;
use Laravel\Mcp\Server\Tools\Annotations\IsReadOnly;

#[Name('requests_delete')]
#[Description('Permanently delete a document request with every file uploaded to it. This cannot be undone, so confirm the exact request with the owner first.')]
#[IsReadOnly(false)]
#[IsDestructive]
class DeleteRequestTool extends WriteTool
{
    /**
     * Handle the tool request.
     */
    public function handle(Request $request, ShowRequest $show, DeleteRequest $delete): Response
    {
        $input = $request->validate(['requestId' => ['required', 'uuid']]);

        try {
            $delete->execute($show->handle($request->user(), $input['requestId']));
        } catch (ApiException $apiException) {
            return Response::error($apiException->getMessage());
        }

        return Response::text('The request and its files were deleted.');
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
