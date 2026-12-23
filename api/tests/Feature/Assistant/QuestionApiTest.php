<?php

declare(strict_types=1);

use App\Models\DocumentRequest;
use App\Models\RequestItem;
use App\Models\User;
use Illuminate\Http\Client\Request as ClientRequest;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Str;
use Illuminate\Testing\TestResponse;

/** @return array{0: DocumentRequest, 1: RequestItem} */
function makeQuestionApiRequest(User $owner, string $title = 'Question API'): array
{
    $request = DocumentRequest::query()->create([
        'owner_id'   => $owner->getKey(),
        'title'      => $title,
        'token_hash' => hash('sha256', Str::random(64)),
        'expires_at' => now()->addDays(14),
    ]);

    return [$request, $request->items()->create(['label' => 'Invoice', 'position' => 1])];
}

function addQuestionApiDocument(RequestItem $item, string $status = 'ready'): string
{
    $document = $item->document()->create([
        'storage_key'   => 'private/'.Str::random(40),
        'original_name' => 'invoice.pdf',
        'mime_type'     => 'application/pdf',
        'size_bytes'    => 1024,
        'sha256'        => hash('sha256', Str::random(32)),
        'uploaded_at'   => now(),
    ]);

    DB::table('document_ingestions')->insert([
        'document_id' => $document->getKey(),
        'status'      => $status,
        'attempts'    => 1,
        'generation'  => 1,
        'updated_at'  => now(),
    ]);

    return (string) $document->getKey();
}

function postQuestionApiRequest(User $owner, string $requestId, array $payload = ['question' => 'What is the invoice total?']): TestResponse
{
    $session = issueSessionFor($owner);
    $token   = queuedSessionToken();
    test()->withCredentials();
    useDevice($token);

    return test()->postJson(
        "/api/v1/requests/{$requestId}/questions",
        $payload,
        ['X-CSRF-Token' => csrfFor($session)],
    );
}

beforeEach(function (): void {
    config([
        'services.ai.url'   => 'http://ai:3001',
        'services.ai.token' => 'test-service-token',
    ]);
});

test('streams mapped citations and records one completed question', function (): void {
    $owner            = User::factory()->create();
    [$request, $item] = makeQuestionApiRequest($owner);
    $documentId       = addQuestionApiDocument($item);

    Http::fake([
        '*' => Http::response(
            "event: citation\ndata: ".json_encode(['n' => 1, 'documentId' => $documentId, 'page' => 2])."\n\n"
            ."event: token\ndata: {\"text\":\"The total is $120.\"}\n\n"
            ."event: done\ndata: {\"found\":true,\"citations\":[1]}\n\n",
            200,
            ['Content-Type' => 'text/event-stream'],
        ),
    ]);

    $response = postQuestionApiRequest($owner, $request->getKey())->assertOk();
    $stream   = $response->streamedContent();

    expect($stream)
        ->toContain('event: citation')
        ->toContain('"itemId":"'.$item->getKey().'"')
        ->toContain('"itemLabel":"Invoice"')
        ->toContain('"originalName":"invoice.pdf"')
        ->toContain('"page":2')
        ->toContain('event: token')
        ->toContain('event: done')
        ->not->toContain('"documentId"');

    expect(DB::table('assistant_questions')->where('owner_id', $owner->getKey())->count())->toBe(1);

    Http::assertSent(function (ClientRequest $sent): bool {
        $payload = $sent->data();

        return $sent->url() === 'http://ai:3001/v1/answer'
            && $sent->hasHeader('Authorization', 'Bearer test-service-token')
            && ($payload['documentIds'] ?? []) !== []
            && ($payload['question'] ?? null) === 'What is the invoice total?';
    });
});

test('does not send unenabled documents to the AI service', function (): void {
    Http::fake(['*' => Http::response("event: done\ndata: {\"found\":false,\"citations\":[]}\n\n", 200, ['Content-Type' => 'text/event-stream'])]);

    $owner                 = User::factory()->create();
    [$request, $readyItem] = makeQuestionApiRequest($owner);
    $readyDocumentId       = addQuestionApiDocument($readyItem);
    $unenabledItem         = $request->items()->create(['label' => 'Unselected', 'position' => 2]);
    $unenabledItem->document()->create([
        'storage_key'   => 'private/unselected.pdf',
        'original_name' => 'unselected.pdf',
        'mime_type'     => 'application/pdf',
        'size_bytes'    => 1024,
        'sha256'        => hash('sha256', 'unselected'),
        'uploaded_at'   => now(),
    ]);

    postQuestionApiRequest($owner, $request->getKey())->assertOk()->streamedContent();

    Http::assertSent(fn (ClientRequest $sent): bool => $sent->url() === 'http://ai:3001/v1/answer'
        && $sent->data()['documentIds']                             === [$readyDocumentId]);

    expect(DB::table('assistant_questions')->where('owner_id', $owner->getKey())->count())->toBe(1);
});

test('records a completed not-found answer against the question quota', function (): void {
    Http::fake(['*' => Http::response("event: done\ndata: {\"found\":false,\"citations\":[]}\n\n", 200, ['Content-Type' => 'text/event-stream'])]);

    $owner            = User::factory()->create();
    [$request, $item] = makeQuestionApiRequest($owner);
    addQuestionApiDocument($item);

    $stream = postQuestionApiRequest($owner, $request->getKey())->assertOk()->streamedContent();

    expect($stream)->toContain('"found":false')
        ->and(DB::table('assistant_questions')->where('owner_id', $owner->getKey())->count())->toBe(1);
});

test('keeps partial output but does not count a failed stream', function (): void {
    Http::fake([
        '*' => Http::response(
            "event: token\ndata: {\"text\":\"Partial answer\"}\n\n"
            ."event: error\ndata: {\"error\":{\"code\":\"ai_unavailable\",\"message\":\"failed\"}}\n\n",
            200,
            ['Content-Type' => 'text/event-stream'],
        ),
    ]);

    $owner            = User::factory()->create();
    [$request, $item] = makeQuestionApiRequest($owner);
    addQuestionApiDocument($item);

    $stream = postQuestionApiRequest($owner, $request->getKey())->assertOk()->streamedContent();

    expect($stream)->toContain('Partial answer')
        ->and($stream)->toContain('"code":"ai_unavailable"')
        ->and(DB::table('assistant_questions')->where('owner_id', $owner->getKey())->count())->toBe(0);
});

test('validates question length before calling the AI service', function (): void {
    Http::fake();

    $owner            = User::factory()->create();
    [$request, $item] = makeQuestionApiRequest($owner);
    addQuestionApiDocument($item);

    postQuestionApiRequest($owner, $request->getKey(), ['question' => str_repeat('x', 501)])
        ->assertUnprocessable()
        ->assertJsonPath('error.code', 'validation_failed');

    Http::assertNothingSent();
});

test('answers from only the requested item', function (): void {
    Http::fake(['*' => Http::response("event: done\ndata: {\"found\":false,\"citations\":[]}\n\n", 200, ['Content-Type' => 'text/event-stream'])]);

    $owner            = User::factory()->create();
    [$request, $item] = makeQuestionApiRequest($owner);
    $documentId       = addQuestionApiDocument($item);
    addQuestionApiDocument($request->items()->create(['label' => 'Contract', 'position' => 2]));

    postQuestionApiRequest($owner, $request->getKey(), ['question' => 'Total?', 'itemId' => $item->getKey()])
        ->assertOk()
        ->streamedContent();

    Http::assertSent(fn (ClientRequest $sent): bool => $sent->data()['documentIds'] === [$documentId]);
});

test('never answers from an item that is not ready or belongs to another request', function (): void {
    Http::fake();

    $owner            = User::factory()->create();
    [$request, $item] = makeQuestionApiRequest($owner);
    addQuestionApiDocument($item);
    $pendingItem = $request->items()->create(['label' => 'Contract', 'position' => 2]);
    addQuestionApiDocument($pendingItem, 'pending');
    [, $foreignItem] = makeQuestionApiRequest(User::factory()->create());
    addQuestionApiDocument($foreignItem);

    foreach ([$pendingItem, $foreignItem] as $unavailable) {
        postQuestionApiRequest($owner, $request->getKey(), ['question' => 'Total?', 'itemId' => $unavailable->getKey()])
            ->assertConflict()
            ->assertJsonPath('error.code', 'qa_not_ready');
    }

    Http::assertNothingSent();
});
