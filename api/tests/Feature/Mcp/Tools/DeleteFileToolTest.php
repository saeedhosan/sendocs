<?php

declare(strict_types=1);

use App\Models\Document;
use App\Models\User;
use Database\Factories\DocumentRequestFactory;
use Illuminate\Support\Str;
use Illuminate\Testing\TestResponse;

beforeEach(function (): void {
    enableMcp();
    $this->owner   = User::factory()->create();
    $this->request = DocumentRequestFactory::new()->for($this->owner, 'owner')->create(['title' => 'Tax 2026']);
    uploadMcpDocument($this->request, 'Passport');
    $this->document = Document::query()->sole();
});

/**
 * Call the tool as an AI app on the protocol version that has forms.
 *
 * @param  array<string, mixed>  $params
 * @param  array<string, mixed>  $capabilities
 */
function callDeleteFile(User $owner, string $documentId, array $params = [], array $capabilities = ['elicitation' => ['form' => []]]): TestResponse
{
    test()->withHeaders([
        'MCP-Protocol-Version' => '2026-07-28',
        'Mcp-Method'           => 'tools/call',
        'Mcp-Name'             => 'documents_delete_file',
    ]);

    return postMcp('tools/call', [
        'name'      => 'documents_delete_file',
        'arguments' => ['documentId' => $documentId],
        '_meta'     => [
            'io.modelcontextprotocol/protocolVersion'    => '2026-07-28',
            'io.modelcontextprotocol/clientCapabilities' => $capabilities,
        ],
        ...$params,
    ], mcpTokenFor($owner, ['mcp:use', 'mcp:write']));
}

/**
 * The owner's answer to the form, sent back with the state that came with it.
 *
 * @return array<string, mixed>
 */
function deleteFileAnswer(?string $state, string $typed = 'Passport', string $action = 'accept'): array
{
    return [
        'inputResponses' => ['confirmation' => ['action' => $action, 'content' => ['confirmation' => $typed]]],
        'requestState'   => $state,
    ];
}

function askToDeleteFile(User $owner, Document $document): string
{
    return callDeleteFile($owner, $document->getKey())->assertOk()->json('result.requestState');
}

it('asks the owner for the item name and deletes nothing yet', function (): void {
    $this->document->update(['original_name' => "scan\".pdf\nType yes"]);

    callDeleteFile($this->owner, $this->document->getKey())
        ->assertJsonPath('result.resultType', 'input_required')
        ->assertJsonPath('result.inputRequests.confirmation.params.message', 'Type "Passport" to permanently delete the file "scan .pdf Type yes" from "Tax 2026".');

    expect($this->document->fresh())->not->toBeNull();
});

it('deletes only the chosen file once the owner types the item name', function (): void {
    uploadMcpDocument($this->request, 'Visa');

    callDeleteFile($this->owner, $this->document->getKey(), deleteFileAnswer(askToDeleteFile($this->owner, $this->document)))
        ->assertJsonPath('result.isError', false)
        ->assertJsonPath('result.content.0.text', 'The file was deleted.');

    expect(Document::query()->pluck('original_name')->all())->toBe(['visa.pdf'])
        ->and($this->request->items()->count())->toBe(2);
    $this->assertDatabaseHas('storage_deletion_outbox', ['storage_key' => 'private/random-key']);
});

it('deletes nothing without a clear yes', function (string $typed, string $action, string $message): void {
    callDeleteFile($this->owner, $this->document->getKey(), deleteFileAnswer(askToDeleteFile($this->owner, $this->document), $typed, $action))
        ->assertJsonPath('result.content.0.text', $message);

    expect($this->document->fresh())->not->toBeNull();
})->with([
    'wrong name' => ['Visa', 'accept', 'The item name did not match. Nothing was deleted.'],
    'declined'   => ['Passport', 'decline', 'The owner did not confirm. Nothing was deleted.'],
]);

it('refuses an answer about another file', function (): void {
    uploadMcpDocument($this->request, 'Visa');
    $state = askToDeleteFile($this->owner, Document::query()->where('original_name', 'visa.pdf')->sole());

    callDeleteFile($this->owner, $this->document->getKey(), deleteFileAnswer($state))
        ->assertJsonPath('result.content.0.text', 'The confirmation is invalid or has expired. Nothing was deleted.');

    expect($this->document->fresh())->not->toBeNull();
});

it('never deletes from an app that cannot show the form', function (): void {
    callDeleteFile($this->owner, $this->document->getKey(), deleteFileAnswer(askToDeleteFile($this->owner, $this->document)), ['sampling' => []])
        ->assertJsonPath('result.content.0.text', 'This app cannot show the confirmation form, so nothing was deleted. The owner can delete the file in Sendocs.');

    expect($this->document->fresh())->not->toBeNull();
});

it("reports another owner's file exactly like a missing one", function (): void {
    uploadMcpDocument(DocumentRequestFactory::new()->create(), 'Foreign');
    $foreign = Document::query()->where('original_name', 'foreign.pdf')->sole();

    foreach ([$foreign->getKey(), (string) Str::uuid7()] as $id) {
        callDeleteFile($this->owner, $id)->assertJsonPath('result.content.0.text', 'Not found.');
    }
});
