<?php

declare(strict_types=1);

use App\Billing\Plan;
use App\Models\DocumentRequest;
use App\Models\RequestItem;
use App\Models\User;
use GuzzleHttp\Psr7\FnStream;
use GuzzleHttp\Psr7\Utils;
use Illuminate\Http\Client\ConnectionException;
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

test('withdraws an answer that cites a document outside the request', function (): void {
    $owner            = User::factory()->create();
    [$request, $item] = makeQuestionApiRequest($owner);
    $documentId       = addQuestionApiDocument($item);
    [, $foreignItem]  = makeQuestionApiRequest(User::factory()->create());
    $foreignId        = addQuestionApiDocument($foreignItem);

    Http::fake(['*' => Http::response(
        "event: citation\ndata: ".json_encode(['n' => 1, 'documentId' => $documentId, 'page' => 2])."\n\n"
        ."event: citation\ndata: ".json_encode(['n' => 2, 'documentId' => $foreignId, 'page' => 1])."\n\n"
        ."event: done\ndata: {\"found\":true,\"citations\":[1,2]}\n\n",
        200,
        ['Content-Type' => 'text/event-stream'],
    )]);

    expect(postQuestionApiRequest($owner, $request->getKey())->assertOk()->streamedContent())
        ->toContain('"n":1')
        ->not->toContain('"n":2')
        ->toContain('"found":false,"citations":[]');
});

test('relays only the known answer stage', function (): void {
    Http::fake(['*' => Http::response(
        "event: stage\ndata: {\"stage\":\"thinking\",\"internal\":\"x\"}\n\n"
        ."event: stage\ndata: {\"stage\":\"other\"}\n\n"
        ."event: done\ndata: {\"found\":false,\"citations\":[]}\n\n",
        200,
        ['Content-Type' => 'text/event-stream'],
    )]);

    $owner            = User::factory()->create();
    [$request, $item] = makeQuestionApiRequest($owner);
    addQuestionApiDocument($item);

    expect(postQuestionApiRequest($owner, $request->getKey())->assertOk()->streamedContent())
        ->toStartWith("event: stage\ndata: {\"stage\":\"thinking\"}\n\n")
        ->not->toContain('other')
        ->not->toContain('internal');
});

test('relays the message of a not-found answer, limited in length', function (): void {
    Http::fake(['*' => Http::response(
        "event: done\ndata: ".json_encode(['found' => false, 'citations' => [], 'message' => str_repeat('a', 1100), 'internal' => 'x'])."\n\n",
        200,
        ['Content-Type' => 'text/event-stream'],
    )]);

    $owner            = User::factory()->create();
    [$request, $item] = makeQuestionApiRequest($owner);
    addQuestionApiDocument($item);

    expect(postQuestionApiRequest($owner, $request->getKey())->assertOk()->streamedContent())
        ->toBe("event: done\ndata: ".json_encode(['found' => false, 'citations' => [], 'message' => str_repeat('a', 1000)])."\n\n");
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

test('returns 401 without an owner session and never calls the AI service', function (): void {
    Http::fake();

    [$request, $item] = makeQuestionApiRequest(User::factory()->create());
    addQuestionApiDocument($item);

    test()->postJson("/api/v1/requests/{$request->getKey()}/questions", ['question' => 'What is the total?'])
        ->assertUnauthorized()
        ->assertJsonPath('error.code', 'unauthenticated');

    Http::assertNothingSent();
});

test('returns 403 without a csrf token and never calls the AI service', function (): void {
    Http::fake();

    $owner            = User::factory()->create();
    [$request, $item] = makeQuestionApiRequest($owner);
    addQuestionApiDocument($item);

    issueSessionFor($owner);
    test()->withCredentials();
    useDevice(queuedSessionToken());

    test()->postJson("/api/v1/requests/{$request->getKey()}/questions", ['question' => 'What is the total?'])
        ->assertForbidden()
        ->assertJsonPath('error.code', 'csrf_failed');

    Http::assertNothingSent();
});

test('returns the same 404 for another owners request and an unknown one, and never calls the AI service', function (): void {
    Http::fake();

    $asker            = User::factory()->create();
    [$request, $item] = makeQuestionApiRequest(User::factory()->create());
    addQuestionApiDocument($item);

    $foreign = postQuestionApiRequest($asker, $request->getKey())
        ->assertNotFound()
        ->assertExactJson(['error' => ['code' => 'not_found', 'message' => 'Not found.']]);
    $unknown = postQuestionApiRequest($asker, (string) Str::uuid())->assertNotFound();

    expect($foreign->content())->toBe($unknown->content())
        ->and(DB::table('assistant_questions')->count())->toBe(0);

    Http::assertNothingSent();
});

test('returns 409 when no document is ready and never calls the AI service', function (string $status): void {
    Http::fake();

    $owner            = User::factory()->create();
    [$request, $item] = makeQuestionApiRequest($owner);
    addQuestionApiDocument($item, $status);

    postQuestionApiRequest($owner, $request->getKey())
        ->assertConflict()
        ->assertJsonPath('error.code', 'qa_not_ready');

    Http::assertNothingSent();
})->with(['pending', 'processing', 'failed', 'unsupported', 'stale']);

test('returns 409 when the monthly quota is used up and never calls the AI service', function (): void {
    Http::fake();

    $owner            = User::factory()->create();
    [$request, $item] = makeQuestionApiRequest($owner);
    addQuestionApiDocument($item);

    foreach (range(1, Plan::Free->assistantQuestionQuota()) as $ignored) {
        DB::table('assistant_questions')->insert([
            'id'         => (string) Str::uuid(),
            'owner_id'   => $owner->getKey(),
            'request_id' => $request->getKey(),
            'created_at' => now(),
        ]);
    }

    postQuestionApiRequest($owner, $request->getKey())
        ->assertConflict()
        ->assertJsonPath('error.code', 'question_quota_exhausted');

    Http::assertNothingSent();
});

test('returns 429 with Retry-After on the eleventh question in a minute', function (): void {
    $this->freezeTime();
    Http::fake(['http://ai:3001/v1/answer' => Http::response(status: 503)]);

    $owner            = User::factory()->create();
    [$request, $item] = makeQuestionApiRequest($owner);
    addQuestionApiDocument($item);

    foreach (range(1, 10) as $ignored) {
        postQuestionApiRequest($owner, $request->getKey())->assertServiceUnavailable();
    }

    postQuestionApiRequest($owner, $request->getKey())
        ->assertTooManyRequests()
        ->assertJsonPath('error.code', 'rate_limited')
        ->assertHeader('Retry-After');

    Http::assertSentCount(10);
});

test('returns 422 for an invalid question and never calls the AI service', function (array $payload): void {
    Http::fake();

    $owner            = User::factory()->create();
    [$request, $item] = makeQuestionApiRequest($owner);
    addQuestionApiDocument($item);

    postQuestionApiRequest($owner, $request->getKey(), $payload)
        ->assertUnprocessable()
        ->assertJsonPath('error.code', 'validation_failed');

    Http::assertNothingSent();
})->with([
    'missing'      => [[]],
    'empty'        => [['question' => '']],
    'only spaces'  => [['question' => '   ']],
    'not a string' => [['question' => ['What is the total?']]],
]);

test('sends only the session owners documents and ignores ids in the payload', function (): void {
    $this->freezeSecond();
    Http::fake([
        'http://ai:3001/v1/answer' => Http::response(
            "event: done\ndata: {\"found\":false,\"citations\":[]}\n\n",
            200,
            ['Content-Type' => 'text/event-stream'],
        ),
    ]);

    $owner            = User::factory()->create();
    [$request, $item] = makeQuestionApiRequest($owner);
    $documentId       = addQuestionApiDocument($item);

    [, $siblingItem] = makeQuestionApiRequest($owner, 'Same owner, other request');
    addQuestionApiDocument($siblingItem);

    $otherOwner                 = User::factory()->create();
    [$otherRequest, $otherItem] = makeQuestionApiRequest($otherOwner);
    $otherDocumentId            = addQuestionApiDocument($otherItem);

    postQuestionApiRequest($owner, $request->getKey(), [
        'question'    => 'What is the invoice total?',
        'ownerId'     => $otherOwner->getKey(),
        'requestId'   => $otherRequest->getKey(),
        'documentIds' => [$otherDocumentId],
    ])->assertOk()->streamedContent();

    Http::assertSentCount(1);
    Http::assertSent(fn (ClientRequest $sent): bool => $sent->data() === [
        'requestId'   => $request->getKey(),
        'ownerId'     => $owner->getKey(),
        'documentIds' => [$documentId],
        'question'    => 'What is the invoice total?',
        'history'     => [],
        'files'       => [[
            'label'      => 'Invoice',
            'fileName'   => 'invoice.pdf',
            'type'       => 'application/pdf',
            'sizeBytes'  => 1024,
            'uploadedAt' => now()->toIso8601String(),
            'status'     => 'ready',
            'selected'   => false,
        ]],
    ]);
});

test('drops citations of documents outside the request', function (): void {
    $owner            = User::factory()->create();
    [$request, $item] = makeQuestionApiRequest($owner);
    addQuestionApiDocument($item);

    [, $otherItem]   = makeQuestionApiRequest(User::factory()->create());
    $otherDocumentId = addQuestionApiDocument($otherItem);

    Http::fake([
        'http://ai:3001/v1/answer' => Http::response(
            "event: citation\ndata: ".json_encode(['n' => 1, 'documentId' => $otherDocumentId, 'page' => 1])."\n\n"
            ."event: done\ndata: {\"found\":true,\"citations\":[1,99]}\n\n",
            200,
            ['Content-Type' => 'text/event-stream'],
        ),
    ]);

    $stream = postQuestionApiRequest($owner, $request->getKey())->assertOk()->streamedContent();

    expect($stream)->toBe("event: done\ndata: {\"found\":false,\"citations\":[]}\n\n");
});

test('returns 503 without upstream details when the AI service refuses the question', function (int $status): void {
    Http::fake([
        'http://ai:3001/v1/answer' => Http::response(
            ['error' => ['code' => 'upstream_code', 'message' => 'Upstream detail']],
            $status,
        ),
    ]);

    $owner            = User::factory()->create();
    [$request, $item] = makeQuestionApiRequest($owner);
    addQuestionApiDocument($item);

    postQuestionApiRequest($owner, $request->getKey())
        ->assertServiceUnavailable()
        ->assertExactJson(['error' => [
            'code'    => 'ai_unavailable',
            'message' => 'The AI service is temporarily unavailable. Try again in a moment.',
        ]]);

    expect(DB::table('assistant_questions')->count())->toBe(0);
})->with([401, 422, 500, 503]);

test('says when the daily AI budget is used up', function (): void {
    Http::fake(['http://ai:3001/v1/answer' => Http::response(['error' => ['code' => 'ai_budget_exceeded']], 429)]);

    $owner            = User::factory()->create();
    [$request, $item] = makeQuestionApiRequest($owner);
    addQuestionApiDocument($item);

    postQuestionApiRequest($owner, $request->getKey())
        ->assertTooManyRequests()
        ->assertJsonPath('error.code', 'ai_budget_exceeded');

    expect(DB::table('assistant_questions')->count())->toBe(0);
});

test('returns 503 when the AI service cannot be reached', function (): void {
    Http::fake(function (): never {
        throw new ConnectionException('Connection refused by http://ai:3001');
    });

    $owner            = User::factory()->create();
    [$request, $item] = makeQuestionApiRequest($owner);
    addQuestionApiDocument($item);

    $response = postQuestionApiRequest($owner, $request->getKey())
        ->assertServiceUnavailable()
        ->assertJsonPath('error.code', 'ai_unavailable');

    expect($response->content())->not->toContain('ai:3001')
        ->and(DB::table('assistant_questions')->count())->toBe(0);
});

test('ends with one error event when the AI stream closes before it is done', function (string $ending): void {
    Http::fake([
        'http://ai:3001/v1/answer' => Http::response(
            "event: token\ndata: {\"text\":\"Partial answer\"}\n\n".$ending,
            200,
            ['Content-Type' => 'text/event-stream'],
        ),
    ]);

    $owner            = User::factory()->create();
    [$request, $item] = makeQuestionApiRequest($owner);
    addQuestionApiDocument($item);

    $stream = postQuestionApiRequest($owner, $request->getKey())->assertOk()->streamedContent();

    expect($stream)->toBe(
        "event: token\ndata: {\"text\":\"Partial answer\"}\n\n"
        ."event: error\ndata: {\"error\":{\"code\":\"ai_unavailable\",\"message\":\"The answer could not be completed.\"}}\n\n",
    )->and(DB::table('assistant_questions')->count())->toBe(0);
})->with([
    'no done event'        => [''],
    'malformed done event' => ["event: done\ndata: not-json\n\n"],
]);

test('ends with one error event when reading the AI stream fails', function (): void {
    $reads = 0;
    $body  = FnStream::decorate(Utils::streamFor(), [
        'eof'  => fn (): bool => false,
        'read' => function () use (&$reads): string {
            throw_if(++$reads > 1, RuntimeException::class, 'Read from http://ai:3001 timed out');

            return "event: token\ndata: {\"text\":\"Partial answer\"}\n\n";
        },
    ]);

    Http::fake([
        'http://ai:3001/v1/answer' => Http::response($body, 200, ['Content-Type' => 'text/event-stream']),
    ]);

    $owner            = User::factory()->create();
    [$request, $item] = makeQuestionApiRequest($owner);
    addQuestionApiDocument($item);

    $stream = postQuestionApiRequest($owner, $request->getKey())->assertOk()->streamedContent();

    expect($stream)
        ->toContain('Partial answer')
        ->toEndWith("event: error\ndata: {\"error\":{\"code\":\"ai_unavailable\",\"message\":\"The answer could not be completed.\"}}\n\n")
        ->not->toContain('ai:3001')
        ->and(DB::table('assistant_questions')->count())->toBe(0);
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

test('sends only the enabled files of this request, without ids or storage details', function (): void {
    Http::fake(['*' => Http::response("event: done\ndata: {\"found\":false,\"citations\":[]}\n\n", 200, ['Content-Type' => 'text/event-stream'])]);
    $this->freezeSecond();

    $owner            = User::factory()->create();
    [$request, $item] = makeQuestionApiRequest($owner);
    addQuestionApiDocument($item);
    addQuestionApiDocument($request->items()->create(['label' => 'Receipt', 'position' => 2]), 'processing');

    $notEnabled = $request->items()->create(['label' => 'Private', 'position' => 3]);
    addQuestionApiDocument($notEnabled);
    DB::table('document_ingestions')->where('document_id', $notEnabled->document()->value('id'))->delete();

    [, $otherRequestItem] = makeQuestionApiRequest($owner, 'Another request');
    addQuestionApiDocument($otherRequestItem);
    [, $otherOwnerItem] = makeQuestionApiRequest(User::factory()->create());
    addQuestionApiDocument($otherOwnerItem);

    postQuestionApiRequest($owner, $request->getKey(), ['question' => 'Which files are here?', 'itemId' => $item->getKey()])
        ->assertOk()
        ->streamedContent();

    $file = ['fileName' => 'invoice.pdf', 'type' => 'application/pdf', 'sizeBytes' => 1024, 'uploadedAt' => now()->toIso8601String()];

    Http::assertSent(fn (ClientRequest $sent): bool => $sent->data()['files'] === [
        ['label' => 'Invoice', ...$file, 'status' => 'ready', 'selected' => true],
        ['label' => 'Receipt', ...$file, 'status' => 'processing', 'selected' => false],
    ]);
});
