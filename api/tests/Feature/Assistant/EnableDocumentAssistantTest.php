<?php

declare(strict_types=1);

use App\Assistant\Jobs\IngestDocumentJob;
use App\Auth\Services\SessionService;
use App\Models\DocumentRequest;
use App\Models\RequestItem;
use App\Models\User;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Queue;
use Illuminate\Testing\TestResponse;

/** @return array{0: DocumentRequest, 1: list<RequestItem>} */
function makeAssistantOptInRequest(User $owner, int $itemCount = 2): array
{
    $request = DocumentRequest::query()->create([
        'owner_id'   => $owner->getKey(),
        'title'      => 'Assistant opt-in',
        'token_hash' => hash('sha256', bin2hex(random_bytes(32))),
        'expires_at' => now()->addDays(14),
    ]);

    $items = [];

    foreach (range(1, $itemCount) as $position) {
        $item = $request->items()->create([
            'label'    => "Document {$position}",
            'position' => $position,
        ]);

        $items[] = $item;
    }

    foreach ($items as $position => $item) {
        $item->document()->create([
            'storage_key'   => "private/{$request->getKey()}/{$position}.pdf",
            'original_name' => "{$position}.pdf",
            'mime_type'     => 'application/pdf',
            'size_bytes'    => 1024,
            'sha256'        => hash('sha256', (string) $position),
            'uploaded_at'   => now(),
        ]);
    }

    return [$request, $items];
}

function enableAssistantForItem(User $owner, string $requestId, string $itemId): TestResponse
{
    $session = app(SessionService::class)->issue($owner);
    test()->withCredentials();
    useDevice(queuedSessionToken());

    return test()->postJson(
        "/api/v1/requests/{$requestId}/items/{$itemId}/assistant",
        [],
        ['X-CSRF-Token' => csrfFor($session)],
    );
}

test('explicitly enables and queues only the selected document', function (): void {
    Queue::fake();

    $owner             = User::factory()->create();
    [$request, $items] = makeAssistantOptInRequest($owner);

    enableAssistantForItem($owner, $request->getKey(), $items[0]->getKey())
        ->assertOk()
        ->assertJsonPath('documentId', $items[0]->document->getKey())
        ->assertJsonPath('qaStatus', 'pending');

    expect(DB::table('document_ingestions')->pluck('document_id')->all())
        ->toBe([$items[0]->document->getKey()]);

    Queue::assertPushed(IngestDocumentJob::class, 1);
    Queue::assertPushed(
        IngestDocumentJob::class,
        fn (IngestDocumentJob $job): bool => $job->documentId === $items[0]->document->getKey(),
    );
});

test('enabling the same document again is idempotent while it is already enabled', function (): void {
    Queue::fake();

    $owner             = User::factory()->create();
    [$request, $items] = makeAssistantOptInRequest($owner);

    enableAssistantForItem($owner, $request->getKey(), $items[0]->getKey())->assertOk();
    enableAssistantForItem($owner, $request->getKey(), $items[0]->getKey())
        ->assertOk()
        ->assertJsonPath('qaStatus', 'pending');

    expect(DB::table('document_ingestions')->count())->toBe(1);
    Queue::assertPushed(IngestDocumentJob::class, 1);
});

test('enabling a failed or unreadable document again queues a new generation', function (string $status): void {
    Queue::fake();

    $owner             = User::factory()->create();
    [$request, $items] = makeAssistantOptInRequest($owner, 1);

    DB::table('document_ingestions')->insert([
        'document_id' => $items[0]->document->getKey(),
        'status'      => $status,
        'error_code'  => 'ingestion_failed',
        'attempts'    => IngestDocumentJob::MAX_ATTEMPTS,
        'generation'  => 1,
        'updated_at'  => now(),
    ]);

    enableAssistantForItem($owner, $request->getKey(), $items[0]->getKey())
        ->assertOk()
        ->assertJsonPath('qaStatus', 'pending');

    $ingestion = DB::table('document_ingestions')->first();

    expect($ingestion->status)->toBe('pending')
        ->and($ingestion->error_code)->toBeNull()
        ->and($ingestion->attempts)->toBe(0)
        ->and($ingestion->generation)->toBe(2);

    Queue::assertPushed(IngestDocumentJob::class, 1);
})->with(['failed', 'unsupported']);

test('does not enable documents uploaded later unless explicitly requested', function (): void {
    Queue::fake();

    $owner             = User::factory()->create();
    [$request, $items] = makeAssistantOptInRequest($owner, 1);

    enableAssistantForItem($owner, $request->getKey(), $items[0]->getKey())->assertOk();

    $futureItem = $request->items()->create([
        'label'    => 'Future upload',
        'position' => 2,
    ]);
    $futureDocument = $futureItem->document()->create([
        'storage_key'   => 'private/future.pdf',
        'original_name' => 'future.pdf',
        'mime_type'     => 'application/pdf',
        'size_bytes'    => 1024,
        'sha256'        => hash('sha256', 'future'),
        'uploaded_at'   => now(),
    ]);

    expect(DB::table('document_ingestions')->where('document_id', $futureDocument->getKey())->exists())
        ->toBeFalse();

    Queue::assertPushed(IngestDocumentJob::class, 1);
});

test('returns the same not-found response for another owners request and an unknown item', function (): void {
    Queue::fake();

    $owner             = User::factory()->create();
    $otherOwner        = User::factory()->create();
    [$request, $items] = makeAssistantOptInRequest($otherOwner);

    $foreign = enableAssistantForItem($owner, $request->getKey(), $items[0]->getKey())
        ->assertNotFound()
        ->assertExactJson(['error' => ['code' => 'not_found', 'message' => 'Not found.']]);

    $unknown = enableAssistantForItem(
        $owner,
        $request->getKey(),
        '00000000-0000-0000-0000-000000000000',
    )->assertNotFound()->assertExactJson([
        'error' => ['code' => 'not_found', 'message' => 'Not found.'],
    ]);

    expect($foreign->content())->toBe($unknown->content());
    expect(DB::table('document_ingestions')->count())->toBe(0);
    Queue::assertNothingPushed();
});

test('requires an authenticated session and csrf token', function (): void {
    $owner             = User::factory()->create();
    [$request, $items] = makeAssistantOptInRequest($owner);

    test()->postJson("/api/v1/requests/{$request->getKey()}/items/{$items[0]->getKey()}/assistant")
        ->assertUnauthorized();

    app(SessionService::class)->issue($owner);
    test()->withCredentials();
    useDevice(queuedSessionToken());

    test()->postJson("/api/v1/requests/{$request->getKey()}/items/{$items[0]->getKey()}/assistant")
        ->assertForbidden()
        ->assertJsonPath('error.code', 'csrf_failed');
});

test('limits how often the owner can retry one document', function (string $status): void {
    test()->freezeSecond();

    Queue::fake();

    $owner             = User::factory()->create();
    [$request, $items] = makeAssistantOptInRequest($owner);
    $retry             = function (int $index = 0) use ($owner, $request, $items, $status): TestResponse {
        DB::table('document_ingestions')->updateOrInsert(
            ['document_id' => $items[$index]->document->getKey()],
            ['status' => $status, 'attempts' => 1, 'generation' => 1, 'updated_at' => now()],
        );

        return enableAssistantForItem($owner, $request->getKey(), $items[$index]->getKey());
    };

    $retry()->assertOk();
    $retry()
        ->assertTooManyRequests()
        ->assertHeader('Retry-After', '60')
        ->assertJsonPath('error.code', 'ai_retry_limited');
    expect(DB::table('document_ingestions')->value('status'))->toBe($status);
    Queue::assertPushed(IngestDocumentJob::class, 1);

    // Another file has its own limit.
    $retry(1)->assertOk();

    foreach (range(1, 2) as $_) {
        test()->travel(61)->seconds();
        $retry()->assertOk();
    }

    test()->travel(61)->seconds();
    $retry()
        ->assertTooManyRequests()
        ->assertJsonPath('error.message', 'AI has tried this file too many times today. Try again in 24 hours.');

    test()->travel(1)->days();
    $retry()->assertOk();
})->with(['failed', 'unsupported']);

test('does not count the first start or a stale document as a retry', function (): void {
    Queue::fake();

    $owner             = User::factory()->create();
    [$request, $items] = makeAssistantOptInRequest($owner, 1);
    $enable            = fn (): TestResponse => enableAssistantForItem($owner, $request->getKey(), $items[0]->getKey());

    $enable()->assertOk();

    foreach (['stale', 'stale', 'failed'] as $status) {
        DB::table('document_ingestions')->update(['status' => $status]);
        $enable()->assertOk()->assertJsonPath('qaStatus', 'pending');
    }
});
