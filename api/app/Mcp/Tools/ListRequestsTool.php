<?php

declare(strict_types=1);

namespace App\Mcp\Tools;

use App\DocumentRequests\Actions\ListRequests;
use App\DocumentRequests\Resources\RequestSummaryResource;
use App\Exceptions\ApiException;
use Illuminate\Contracts\JsonSchema\JsonSchema;
use Illuminate\JsonSchema\Types\Type;
use Laravel\Mcp\Request;
use Laravel\Mcp\Response;
use Laravel\Mcp\ResponseFactory;
use Laravel\Mcp\Server\Attributes\Description;
use Laravel\Mcp\Server\Attributes\Name;
use Laravel\Mcp\Server\Tool;
use Laravel\Mcp\Server\Tools\Annotations\IsReadOnly;

#[Name('requests_list')]
#[Description("List the signed-in owner's document requests, newest first, with each one's upload progress.")]
#[IsReadOnly]
class ListRequestsTool extends Tool
{
    /**
     * Handle the tool request.
     */
    public function handle(Request $request, ListRequests $list): Response|ResponseFactory
    {
        $input = $request->validate([
            'limit'  => ['sometimes', 'integer', 'min:1', 'max:100'],
            'cursor' => ['sometimes', 'nullable', 'string'],
        ]);

        try {
            $page = $list->handle($request->user(), (int) ($input['limit'] ?? 20), $input['cursor'] ?? null);
        } catch (ApiException $apiException) {
            return Response::error($apiException->getMessage());
        }

        return Response::structured([
            'data'       => RequestSummaryResource::collection($page->items())->resolve(),
            'nextCursor' => $page->nextCursor()?->encode(),
        ]);
    }

    /**
     * Get the tool's input schema.
     *
     * @return array<string, Type>
     */
    public function schema(JsonSchema $schema): array
    {
        return [
            'limit'  => $schema->integer()->min(1)->max(100)->description('How many requests to return. Default 20.'),
            'cursor' => $schema->string()->description('nextCursor from the previous page.'),
        ];
    }
}
