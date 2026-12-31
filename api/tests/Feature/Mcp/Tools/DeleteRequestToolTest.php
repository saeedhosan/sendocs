<?php

declare(strict_types=1);

use App\Models\Document;
use App\Models\DocumentRequest;
use App\Models\User;
use Database\Factories\DocumentRequestFactory;
use Illuminate\Support\Str;
use Illuminate\Testing\TestResponse;

beforeEach(function (): void {
    enableMcp();
    $this->owner   = User::factory()->create();
    $this->request = DocumentRequestFactory::new()->for($this->owner, 'owner')->create(['title' => 'Tax 2026']);
});

/**
 * Call the delete tool as an AI app on the protocol version that has forms.
 *
 * @param  array<string, mixed>  $params
 * @param  array<string, mixed>  $capabilities
 */
function callDelete(User $owner, string $requestId, array $params = [], array $capabilities = ['elicitation' => ['form' => []]]): TestResponse
{
    test()->withHeaders([
        'MCP-Protocol-Version' => '2026-07-28',
        'Mcp-Method'           => 'tools/call',
        'Mcp-Name'             => 'requests_delete',
    ]);

    return postMcp('tools/call', [
        'name'      => 'requests_delete',
        'arguments' => ['requestId' => $requestId],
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
function deleteAnswer(?string $state, string $typed = 'Tax 2026', string $action = 'accept'): array
{
    return [
        'inputResponses' => ['confirmation' => ['action' => $action, 'content' => ['confirmation' => $typed]]],
        'requestState'   => $state,
    ];
}

function askToDelete(User $owner, DocumentRequest $request): string
{
    return callDelete($owner, $request->getKey())->assertOk()->json('result.requestState');
}

it('asks the owner for the title and deletes nothing yet', function (): void {
    callDelete($this->owner, $this->request->getKey())
        ->assertOk()
        ->assertJsonPath('result.resultType', 'input_required')
        ->assertJsonPath('result.inputRequests.confirmation.method', 'elicitation/create')
        ->assertJsonPath('result.inputRequests.confirmation.params.mode', 'form')
        ->assertJsonPath('result.inputRequests.confirmation.params.message', 'Type "Tax 2026" to permanently delete this request and every file uploaded to it.')
        ->assertJsonPath('result.inputRequests.confirmation.params.requestedSchema.required', ['confirmation'])
        ->assertJsonMissingPath('result.content');

    expect($this->request->fresh())->not->toBeNull();
});

it('deletes only the chosen request, with its files, once the owner types its title', function (): void {
    $other = DocumentRequestFactory::new()->for($this->owner, 'owner')->create();
    uploadMcpDocument($this->request, 'Passport');

    callDelete($this->owner, $this->request->getKey(), deleteAnswer(askToDelete($this->owner, $this->request), ' Tax 2026 '))
        ->assertOk()
        ->assertJsonPath('result.isError', false)
        ->assertJsonPath('result.content.0.text', 'The request and its files were deleted.');

    expect(DocumentRequest::query()->pluck('id')->all())->toBe([$other->getKey()])
        ->and(Document::query()->count())->toBe(0);
    $this->assertDatabaseHas('storage_deletion_outbox', ['storage_key' => 'private/random-key']);
});

it('deletes nothing without a clear yes', function (string $typed, string $action, string $message): void {
    callDelete($this->owner, $this->request->getKey(), deleteAnswer(askToDelete($this->owner, $this->request), $typed, $action))
        ->assertJsonPath('result.content.0.text', $message);

    expect($this->request->fresh())->not->toBeNull();
})->with([
    'wrong title' => ['Visa', 'accept', 'The title did not match. Nothing was deleted.'],
    'declined'    => ['Tax 2026', 'decline', 'The owner did not confirm. Nothing was deleted.'],
    'cancelled'   => ['Tax 2026', 'cancel', 'The owner did not confirm. Nothing was deleted.'],
]);

it('refuses an answer to a question Sendocs did not ask', function (Closure $state): void {
    callDelete($this->owner, $this->request->getKey(), deleteAnswer($state->call($this)))
        ->assertJsonPath('result.isError', true)
        ->assertJsonPath('result.content.0.text', 'The confirmation is invalid or has expired. Nothing was deleted.');

    expect($this->request->fresh())->not->toBeNull();
})->with([
    'no state'          => [fn (): ?string => null],
    'made up'           => [fn (): string => 'nonsense'],
    'about another one' => [fn (): string => askToDelete(
        $this->owner,
        DocumentRequestFactory::new()->for($this->owner, 'owner')->create(['title' => 'Tax 2026']),
    )],
    'expired' => [function (): string {
        $state = askToDelete($this->owner, $this->request);
        $this->travel(11)->minutes();

        return $state;
    }],
]);

it('never deletes from an app that cannot show the form', function (array $capabilities): void {
    callDelete($this->owner, $this->request->getKey(), deleteAnswer(askToDelete($this->owner, $this->request)), $capabilities)
        ->assertJsonPath('result.isError', true)
        ->assertJsonPath('result.content.0.text', 'This app cannot show the confirmation form, so nothing was deleted. The owner can delete the request in Sendocs.');

    expect($this->request->fresh())->not->toBeNull();
})->with([
    'no questions' => [['sampling' => []]],
    'only links'   => [['elicitation' => ['url' => []]]],
]);

it("reports another owner's request exactly like a missing one", function (): void {
    $foreign = DocumentRequestFactory::new()->create();

    foreach ([$foreign->getKey(), (string) Str::uuid7()] as $id) {
        callDelete($this->owner, $id)->assertJsonPath('result.content.0.text', 'Not found.');
    }
});

it('refuses an id that is not a uuid', function (): void {
    callDelete($this->owner, 'nonsense')->assertJsonPath('result.isError', true);
});
