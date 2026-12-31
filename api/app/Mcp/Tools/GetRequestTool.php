<?php

declare(strict_types=1);

namespace App\Mcp\Tools;

use App\DocumentRequests\Actions\ShowRequest;
use App\Exceptions\ApiException;
use App\Mcp\Tools\Concerns\DescribesRequest;
use Illuminate\Contracts\JsonSchema\JsonSchema;
use Illuminate\JsonSchema\Types\Type;
use Laravel\Mcp\Request;
use Laravel\Mcp\Response;
use Laravel\Mcp\ResponseFactory;
use Laravel\Mcp\Server\Attributes\Description;
use Laravel\Mcp\Server\Attributes\Name;
use Laravel\Mcp\Server\Tool;
use Laravel\Mcp\Server\Tools\Annotations\IsReadOnly;

#[Name('requests_get')]
#[Description("View one of the signed-in owner's document requests: its items and the details of each uploaded file. File contents are not included.")]
#[IsReadOnly]
class GetRequestTool extends Tool
{
    use DescribesRequest;

    /**
     * Handle the tool request.
     */
    public function handle(Request $request, ShowRequest $show): Response|ResponseFactory
    {
        $input = $request->validate(['requestId' => ['required', 'uuid']]);

        try {
            return $this->describe($show->handle($request->user(), $input['requestId']));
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
