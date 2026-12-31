<?php

declare(strict_types=1);

namespace App\Mcp\Tools;

use App\DocumentRequests\Actions\DeleteRequest;
use App\DocumentRequests\Actions\ShowRequest;
use App\Exceptions\ApiException;
use App\Mcp\Tools\Concerns\ConfirmsDeletion;
use App\Models\User;
use Illuminate\Contracts\JsonSchema\JsonSchema;
use Illuminate\Http\Request as HttpRequest;
use Illuminate\JsonSchema\Types\Type;
use Laravel\Mcp\Request;
use Laravel\Mcp\Response;
use Laravel\Mcp\ResponseFactory;
use Laravel\Mcp\Server\Attributes\Description;
use Laravel\Mcp\Server\Attributes\Name;
use Laravel\Mcp\Server\Tools\Annotations\IsDestructive;
use Laravel\Mcp\Server\Tools\Annotations\IsReadOnly;

#[Name('requests_delete')]
#[Description('Permanently delete a document request with every file uploaded to it. This cannot be undone. The owner is shown a form and must type the title of the request to confirm.')]
#[IsReadOnly(false)]
#[IsDestructive]
class DeleteRequestTool extends WriteTool
{
    use ConfirmsDeletion;

    /**
     * Handle the tool request. Nothing is deleted until the owner answers the form.
     */
    public function handle(Request $request, HttpRequest $http, ShowRequest $show, DeleteRequest $delete): Response|ResponseFactory
    {
        $input = $request->validate(['requestId' => ['required', 'uuid']]);

        if (! $this->canShowForm($request)) {
            return Response::error('This app cannot show the confirmation form, so nothing was deleted. The owner can delete the request in Sendocs.');
        }

        /** @var User $owner */
        $owner = $request->user();

        try {
            $documentRequest = $show->handle($owner, $input['requestId']);
        } catch (ApiException $apiException) {
            return Response::error($apiException->getMessage());
        }

        $unconfirmed = $this->unconfirmed(
            $http,
            $owner,
            $documentRequest->getKey(),
            "Type \"{$documentRequest->title}\" to permanently delete this request and every file uploaded to it.",
            'title',
            $documentRequest->title,
        );

        if ($unconfirmed !== null) {
            return $unconfirmed;
        }

        try {
            $delete->execute($documentRequest);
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
