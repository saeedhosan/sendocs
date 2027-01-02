<?php

declare(strict_types=1);

use App\Auth\Services\SessionService;
use App\Models\Document;
use App\Models\DocumentRequest;
use App\Models\User;
use Illuminate\Support\Facades\DB;

function makeQaStatusRequest(User $owner): DocumentRequest
{
    return DocumentRequest::query()->create([
        'owner_id'   => $owner->getKey(),
        'title'      => 'QA status',
        'token_hash' => hash('sha256', bin2hex(random_bytes(32))),
        'expires_at' => now()->addDays(14),
    ]);
}

function addQaStatusDocument(DocumentRequest $request, int $position, ?string $status): Document
{
    $item = $request->items()->create([
        'label'    => "Document {$position}",
        'position' => $position,
    ]);

    $document = $item->document()->create([
        'storage_key'   => "private/{$request->getKey()}/{$position}.pdf",
        'original_name' => "{$position}.pdf",
        'mime_type'     => 'application/pdf',
        'size_bytes'    => 1024,
        'sha256'        => hash('sha256', (string) $position),
        'uploaded_at'   => now(),
    ]);

    if ($status !== null) {
        DB::table('document_ingestions')->insert([
            'document_id' => $document->getKey(),
            'status'      => $status,
            'updated_at'  => now(),
        ]);
    }

    return $document;
}

test('exposes the ingestion status of an enabled document', function (string $status): void {
    $owner   = User::factory()->create();
    $request = makeQaStatusRequest($owner);
    addQaStatusDocument($request, 1, $status);

    app(SessionService::class)->issue($owner);
    test()->withCredentials();
    useDevice(queuedSessionToken());

    test()->getJson("/api/v1/requests/{$request->getKey()}")
        ->assertOk()
        ->assertJsonPath('items.0.document.qaStatus', $status);
})->with(['pending', 'processing', 'ready', 'failed', 'unsupported', 'stale']);

test('says an enabled document is being retried, but never why', function (string $status, ?string $errorCode, bool $retrying): void {
    $owner    = User::factory()->create();
    $request  = makeQaStatusRequest($owner);
    $document = addQaStatusDocument($request, 1, $status);
    DB::table('document_ingestions')->where('document_id', $document->getKey())->update(['error_code' => $errorCode]);

    app(SessionService::class)->issue($owner);
    test()->withCredentials();
    useDevice(queuedSessionToken());

    $response = test()->getJson("/api/v1/requests/{$request->getKey()}")
        ->assertOk()
        ->assertJsonPath('items.0.document.qaRetrying', $retrying);

    if ($errorCode !== null) {
        $response->assertDontSee($errorCode);
    }
})->with([
    'first attempt waiting'   => ['pending', null, false],
    'first attempt running'   => ['processing', null, false],
    'waiting after a failure' => ['pending', 'ai_unavailable', true],
    'running after a failure' => ['processing', 'ai_unavailable', true],
    'earlier call still runs' => ['pending', 'ingest_running', false],
    'failed for good'         => ['failed', 'ai_unavailable', false],
]);

test('reports each document separately and null when Ask AI is not enabled', function (): void {
    $owner   = User::factory()->create();
    $request = makeQaStatusRequest($owner);
    addQaStatusDocument($request, 1, 'ready');
    addQaStatusDocument($request, 2, null);
    $request->items()->create(['label' => 'Waiting', 'position' => 3]);

    app(SessionService::class)->issue($owner);
    test()->withCredentials();
    useDevice(queuedSessionToken());

    $items = test()->getJson("/api/v1/requests/{$request->getKey()}")
        ->assertOk()
        ->json('items');

    expect($items[0]['document']['qaStatus'])->toBe('ready')
        ->and($items[1]['document'])->toHaveKey('qaStatus', null)
        ->and($items[2]['document'])->toBeNull();
});

test('loads every status with one query', function (): void {
    $owner   = User::factory()->create();
    $request = makeQaStatusRequest($owner);

    foreach (range(1, 3) as $position) {
        addQaStatusDocument($request, $position, 'ready');
    }

    app(SessionService::class)->issue($owner);
    test()->withCredentials();
    useDevice(queuedSessionToken());

    DB::enableQueryLog();
    test()->getJson("/api/v1/requests/{$request->getKey()}")->assertOk();

    $queries = array_filter(
        DB::getQueryLog(),
        static fn (array $entry): bool => str_contains((string) $entry['query'], 'document_ingestions'),
    );

    expect($queries)->toHaveCount(1);
});
