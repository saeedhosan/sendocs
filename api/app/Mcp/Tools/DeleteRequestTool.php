<?php

declare(strict_types=1);

namespace App\Mcp\Tools;

use App\DocumentRequests\Actions\DeleteRequest;
use App\DocumentRequests\Actions\ShowRequest;
use App\Exceptions\ApiException;
use App\Mcp\Tools\Concerns\ConfirmationForm;
use App\Models\DocumentRequest;
use Illuminate\Contracts\Encryption\DecryptException;
use Illuminate\Contracts\JsonSchema\JsonSchema;
use Illuminate\Http\Request as HttpRequest;
use Illuminate\JsonSchema\Types\Type;
use Illuminate\Support\Facades\Crypt;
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
    private const int CONFIRMATION_MINUTES = 10;

    /**
     * Handle the tool request. Nothing is deleted until the owner answers the form,
     * which the AI app shows; the model itself cannot answer it.
     */
    public function handle(Request $request, HttpRequest $http, ShowRequest $show, DeleteRequest $delete): Response|ResponseFactory
    {
        $input = $request->validate(['requestId' => ['required', 'uuid']]);

        if (! $this->canShowForm($request)) {
            return Response::error('This app cannot show the confirmation form, so nothing was deleted. The owner can delete the request in Sendocs.');
        }

        try {
            $documentRequest = $show->handle($request->user(), $input['requestId']);
        } catch (ApiException $apiException) {
            return Response::error($apiException->getMessage());
        }

        $answer = $http->json('params.inputResponses.'.ConfirmationForm::KEY);

        if (! is_array($answer)) {
            return $this->askOwner($documentRequest);
        }

        if (! $this->wasAsked($documentRequest, $http->json('params.requestState'))) {
            return Response::error('The confirmation is invalid or has expired. Nothing was deleted.');
        }

        if (($answer['action'] ?? null) !== 'accept') {
            return Response::text('The owner did not confirm. Nothing was deleted.');
        }

        $typed = data_get($answer, 'content.'.ConfirmationForm::KEY);

        if (! is_string($typed) || trim($typed) !== $documentRequest->title) {
            return Response::error('The title did not match. Nothing was deleted.');
        }

        $delete->execute($documentRequest);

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

    /**
     * Whether the app said, on this call, that it can show a form. An app that names
     * no kind of question supports forms.
     */
    private function canShowForm(Request $request): bool
    {
        return $request->clientSupports('elicitation.form')
            || ($request->clientSupports('elicitation') && ! $request->clientSupports('elicitation.url'));
    }

    private function askOwner(DocumentRequest $documentRequest): ConfirmationForm
    {
        return new ConfirmationForm(
            "Type \"{$documentRequest->title}\" to permanently delete this request and every file uploaded to it.",
            'Request title',
            Crypt::encryptString(json_encode([
                'delete'    => $documentRequest->getKey(),
                'owner'     => $documentRequest->owner_id,
                'expiresAt' => now()->addMinutes(self::CONFIRMATION_MINUTES)->getTimestamp(),
            ], JSON_THROW_ON_ERROR)),
        );
    }

    /**
     * Whether Sendocs asked this owner about this request, recently. The state comes
     * back through the app, so it is encrypted and signed.
     */
    private function wasAsked(DocumentRequest $documentRequest, mixed $state): bool
    {
        try {
            $asked = json_decode(Crypt::decryptString(is_string($state) ? $state : ''), true);
        } catch (DecryptException) {
            return false;
        }

        return is_array($asked)
            && ($asked['delete'] ?? null) === $documentRequest->getKey()
            && ($asked['owner'] ?? null)  === $documentRequest->owner_id
            && ($asked['expiresAt'] ?? 0) > now()->getTimestamp();
    }
}
