<?php

declare(strict_types=1);

namespace App\Mcp\Tools;

use App\DocumentRequests\Actions\DeleteDocument;
use App\Exceptions\ApiException;
use App\Mcp\Tools\Concerns\ConfirmsDeletion;
use App\Models\Document;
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

#[Name('documents_delete_file')]
#[Description('Permanently delete one uploaded file. This cannot be undone; its item goes back to waiting for a file. The owner is shown a form and must type the name of the item to confirm.')]
#[IsReadOnly(false)]
#[IsDestructive]
class DeleteFileTool extends WriteTool
{
    use ConfirmsDeletion;

    /**
     * Handle the tool request. Nothing is deleted until the owner answers the form.
     */
    public function handle(Request $request, HttpRequest $http, DeleteDocument $delete): Response|ResponseFactory
    {
        $input = $request->validate(['documentId' => ['required', 'uuid']]);

        if (! $this->canShowForm($request)) {
            return Response::error('This app cannot show the confirmation form, so nothing was deleted. The owner can delete the file in Sendocs.');
        }

        /** @var User $owner */
        $owner    = $request->user();
        $document = Document::query()
            ->whereKey($input['documentId'])
            ->ownedBy($owner)
            ->with('requestItem.request')
            ->first();

        if ($document === null) {
            return Response::error('Not found.');
        }

        // The owner types the item's name, which they chose; the client chose the file's.
        $item = $document->requestItem;

        $unconfirmed = $this->unconfirmed(
            $http,
            $owner,
            $document->getKey(),
            "Type \"{$item->label}\" to permanently delete the file \"{$this->plain($document->original_name)}\" from \"{$item->request->title}\".",
            'item name',
            $item->label,
        );

        if ($unconfirmed !== null) {
            return $unconfirmed;
        }

        try {
            $delete->execute($item->request, $item->getKey());
        } catch (ApiException $apiException) {
            return Response::error($apiException->getMessage());
        }

        return Response::text('The file was deleted.');
    }

    /**
     * Get the tool's input schema.
     *
     * @return array<string, Type>
     */
    public function schema(JsonSchema $schema): array
    {
        return [
            'documentId' => $schema->string()->required()->description('The id of an uploaded document, from documents_list_files or requests_get.'),
        ];
    }
}
