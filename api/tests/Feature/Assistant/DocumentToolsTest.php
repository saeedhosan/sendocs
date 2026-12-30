<?php

declare(strict_types=1);

use App\Assistant\Services\ToolContext;
use App\Models\Document;
use App\Models\DocumentRequest;
use App\Models\User;
use Illuminate\Support\Facades\Crypt;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;
use Illuminate\Testing\TestResponse;

function makeToolRequest(User $owner): DocumentRequest
{
    return DocumentRequest::query()->create([
        'owner_id'   => $owner->getKey(),
        'title'      => 'Year-end files',
        'token_hash' => hash('sha256', Str::random(64)),
        'expires_at' => now()->addDays(14),
    ]);
}

/** Add an uploaded document; with no status it is not enabled for Ask AI. */
function addToolDocument(DocumentRequest $request, string $label, ?string $status = 'ready'): Document
{
    $document = $request->items()
        ->create(['label' => $label, 'position' => $request->items()->count() + 1])
        ->document()
        ->create([
            'storage_key'   => 'private/'.Str::random(40),
            'original_name' => Str::slug($label).'.pdf',
            'mime_type'     => 'application/pdf',
            'size_bytes'    => 1024,
            'sha256'        => hash('sha256', $label),
            'uploaded_at'   => now(),
        ]);

    if ($status !== null) {
        DB::table('document_ingestions')->insert([
            'document_id' => $document->getKey(),
            'status'      => $status,
            'attempts'    => 1,
            'generation'  => 1,
            'updated_at'  => now(),
        ]);
    }

    return $document;
}

/** @param  array<string, mixed>  $arguments */
function callTool(string $tool, ?string $context, array $arguments = [], ?string $token = 'test-service-token'): TestResponse
{
    return test()->postJson('/internal/v1/tools/'.$tool, $arguments, array_filter([
        'Authorization'  => $token === null ? null : 'Bearer '.$token,
        'X-Tool-Context' => $context,
    ], static fn (?string $value): bool => $value !== null));
}

beforeEach(function (): void {
    config([
        'services.ai.token'          => 'test-service-token',
        'services.ai.document_tools' => true,
    ]);

    $this->owner   = User::factory()->create();
    $this->request = makeToolRequest($this->owner);
    $this->context = ToolContext::issue($this->owner, $this->request);
});

test('lists only the documents enabled for Ask AI, with only the fields the AI needs', function (): void {
    $invoice = addToolDocument($this->request, 'Invoice');
    addToolDocument($this->request, 'Private contract', null);
    $receipt = addToolDocument($this->request, 'Receipt', 'processing');

    callTool('documents.list', $this->context)->assertOk()->assertExactJson([
        'documents' => [
            ['id' => $invoice->id, 'label' => 'Invoice', 'fileName' => 'invoice.pdf', 'status' => 'ready'],
            ['id' => $receipt->id, 'label' => 'Receipt', 'fileName' => 'receipt.pdf', 'status' => 'processing'],
        ],
        'truncated' => false,
    ]);
});

test('cuts a list over the limit and says so', function (): void {
    foreach (range(1, 51) as $number) {
        addToolDocument($this->request, 'File '.$number);
    }

    callTool('documents.list', $this->context)
        ->assertOk()
        ->assertJsonCount(50, 'documents')
        ->assertJsonPath('truncated', true);
});

test('gets one document without its storage key, hash, or a download link', function (): void {
    $this->freezeSecond();
    $invoice = addToolDocument($this->request, 'Invoice');

    callTool('documents.get', $this->context, ['documentId' => $invoice->id])->assertOk()->assertExactJson([
        'document' => [
            'id'         => $invoice->id,
            'label'      => 'Invoice',
            'fileName'   => 'invoice.pdf',
            'status'     => 'ready',
            'mimeType'   => 'application/pdf',
            'sizeBytes'  => 1024,
            'uploadedAt' => now()->toIso8601String(),
        ],
    ]);
});

test('does not find documents outside the context', function (): void {
    $otherOwner   = addToolDocument(makeToolRequest(User::factory()->create()), 'Other owner');
    $otherRequest = addToolDocument(makeToolRequest($this->owner), 'Other request');
    $notEnabled   = addToolDocument($this->request, 'Not enabled', null);

    foreach ([$otherOwner, $otherRequest, $notEnabled] as $document) {
        callTool('documents.get', $this->context, ['documentId' => $document->id])
            ->assertNotFound()
            ->assertJsonPath('error.code', 'not_found');
    }

    callTool('documents.list', $this->context)->assertOk()->assertJsonCount(0, 'documents');
});

test('refuses a request that belongs to another owner', function (): void {
    $foreign = makeToolRequest(User::factory()->create());
    addToolDocument($foreign, 'Invoice');

    callTool('documents.list', ToolContext::issue($this->owner, $foreign))->assertNotFound();
});

test('refuses arguments that try to choose an owner or request', function (string $tool, string $argument): void {
    $document  = addToolDocument($this->request, 'Invoice');
    $arguments = $tool === 'documents.get' ? ['documentId' => $document->id] : [];

    callTool($tool, $this->context, [...$arguments, $argument => (string) Str::uuid()])
        ->assertUnprocessable()
        ->assertJsonStructure(['error' => ['details' => [$argument]]]);
})->with(['documents.list', 'documents.get'], ['ownerId', 'requestId']);

test('validates the document id', function (array $arguments): void {
    callTool('documents.get', $this->context, $arguments)
        ->assertUnprocessable()
        ->assertJsonPath('error.code', 'validation_failed');
})->with([
    'missing'    => [[]],
    'not a uuid' => [['documentId' => 'invoice']],
    'a list'     => [['documentId' => ['a']]],
]);

test('refuses every call while the feature is off, which is the default', function (string $tool): void {
    config(['services.ai.document_tools' => (require config_path('services.php'))['ai']['document_tools']]);
    $document = addToolDocument($this->request, 'Invoice');

    callTool($tool, $this->context, ['documentId' => $document->id])
        ->assertForbidden()
        ->assertExactJson(['error' => ['code' => 'tools_disabled', 'message' => 'Document tools are turned off.']]);
})->with(['documents.list', 'documents.get']);

test('refuses a missing or wrong service token', function (?string $token): void {
    callTool('documents.list', $this->context, token: $token)->assertUnauthorized();
})->with([null, 'wrong-token']);

test('refuses every call when no service token is configured', function (): void {
    config(['services.ai.token' => '']);

    callTool('documents.list', $this->context, token: '')->assertUnauthorized();
});

test('refuses a missing, forged, or foreign context', function (Closure $context): void {
    callTool('documents.list', $context($this->owner, $this->request))
        ->assertUnauthorized()
        ->assertJsonPath('error.code', 'invalid_tool_context');
})->with([
    'missing' => [fn (): ?string => null],
    'forged'  => [fn (User $owner, DocumentRequest $request): string => base64_encode((string) json_encode([
        'purpose' => 'assistant-tools', 'ownerId' => $owner->id, 'requestId' => $request->id, 'expiresAt' => 9999999999,
    ]))],
    'encrypted for something else' => [fn (User $owner, DocumentRequest $request): string => Crypt::encryptString((string) json_encode([
        'ownerId' => $owner->id, 'requestId' => $request->id, 'expiresAt' => 9999999999,
    ]))],
    'encrypted but not JSON' => [fn (): string => Crypt::encryptString('text')],
]);

test('refuses an expired context', function (): void {
    $this->travel(301)->seconds();

    callTool('documents.list', $this->context)->assertUnauthorized();
});

test('refuses the context of a deleted account', function (): void {
    $this->owner->delete();

    callTool('documents.list', $this->context)->assertUnauthorized();
});
