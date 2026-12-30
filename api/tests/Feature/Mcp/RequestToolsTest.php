<?php

declare(strict_types=1);

use App\Models\User;
use Database\Factories\DocumentRequestFactory;
use Illuminate\Support\Facades\Storage;
use Illuminate\Support\Str;
use Illuminate\Testing\TestResponse;

beforeEach(function (): void {
    enableMcp();
    Storage::fake();
    $this->owner = User::factory()->create();
    $this->token = mcpTokenFor($this->owner);
});

/**
 * Call one tool as the test's owner.
 *
 * @param  array<string, mixed>  $arguments
 */
function callMcpTool(string $name, array $arguments = []): TestResponse
{
    return postMcp('tools/call', ['name' => $name, 'arguments' => (object) $arguments], test()->token)->assertOk();
}

it('offers only read-only tools', function (): void {
    $tools = postMcp('tools/list', token: $this->token)->assertOk()->json('result.tools');

    expect(array_column($tools, 'name'))->toBe(['requests_list', 'requests_get'])
        ->and(array_column(array_column($tools, 'annotations'), 'readOnlyHint'))->toBe([true, true]);
});

it("lists only the owner's requests, page by page", function (): void {
    DocumentRequestFactory::new()->create();
    DocumentRequestFactory::new()->create(['owner_id' => $this->owner->getKey(), 'title' => 'Older', 'created_at' => now()->subDay()]);
    DocumentRequestFactory::new()->create(['owner_id' => $this->owner->getKey(), 'title' => 'Newer']);

    $first = callMcpTool('requests_list', ['limit' => 1])->json('result.structuredContent');
    $last  = callMcpTool('requests_list', ['limit' => 1, 'cursor' => $first['nextCursor']])->json('result.structuredContent');

    expect(array_column([...$first['data'], ...$last['data']], 'title'))->toBe(['Newer', 'Older'])
        ->and($last['nextCursor'])->toBeNull();
});

it('views a request with its file details but no download link', function (): void {
    $request = DocumentRequestFactory::new()->create(['owner_id' => $this->owner->getKey()]);
    $request->items()->create(['label' => 'Passport', 'position' => 1])->document()->create([
        'storage_key'   => 'private/random-key',
        'original_name' => 'passport.pdf',
        'mime_type'     => 'application/pdf',
        'size_bytes'    => 1024,
        'sha256'        => hash('sha256', 'passport'),
        'uploaded_at'   => now(),
    ]);

    $document = callMcpTool('requests_get', ['requestId' => $request->getKey()])
        ->assertJsonPath('result.structuredContent.id', $request->getKey())
        ->json('result.structuredContent.items.0.document');

    expect($document)->toMatchArray(['originalName' => 'passport.pdf'])
        ->not->toHaveKey('downloadUrl');
});

it("reports another owner's request exactly like a missing one", function (): void {
    $foreign = DocumentRequestFactory::new()->create();

    $results = array_map(
        fn (string $id): array => callMcpTool('requests_get', ['requestId' => $id])->json('result'),
        [$foreign->getKey(), (string) Str::uuid7()],
    );

    expect($results[0])->toBe($results[1])
        ->and($results[0]['isError'])->toBeTrue();
});

it('ignores an owner named in the arguments', function (): void {
    $foreign = DocumentRequestFactory::new()->create();

    callMcpTool('requests_list', ['owner_id' => $foreign->owner_id, 'userId' => $foreign->owner_id])
        ->assertJsonPath('result.structuredContent.data', []);
});

it('refuses invalid arguments', function (string $tool, array $arguments): void {
    callMcpTool($tool, $arguments)->assertJsonPath('result.isError', true);
})->with([
    'limit too large' => ['requests_list', ['limit' => 101]],
    'broken cursor'   => ['requests_list', ['cursor' => 'nonsense']],
    'id not a uuid'   => ['requests_get', ['requestId' => 'nonsense']],
    'id missing'      => ['requests_get', []],
]);
