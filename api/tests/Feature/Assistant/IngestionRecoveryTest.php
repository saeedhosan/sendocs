<?php

declare(strict_types=1);

use App\Assistant\Actions\EnableDocumentAssistant;
use App\Assistant\Jobs\IngestDocumentJob;
use App\Assistant\Services\AiDocumentFile;
use App\Assistant\Services\AiServiceClient;
use App\Exceptions\ApiException;
use App\Models\Document;
use App\Models\DocumentRequest;
use App\Models\User;
use Illuminate\Http\Client\Request as ClientRequest;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Facades\Queue;
use Illuminate\Support\Facades\Storage;

beforeEach(function (): void {
    config([
        'services.ai.url'     => 'http://ai:3001',
        'services.ai.token'   => 'test-service-token',
        'filesystems.default' => 'local',
    ]);

    $this->freezeSecond();
    Storage::fake('local')->put('private/identity.pdf', '%PDF-1.7 identity');
    Queue::fake();
});

/**
 * A document enabled for Ask AI, with its ingestion row.
 *
 * @param  array<string, mixed>  $ingestion
 */
function ingestedDocument(array $ingestion = []): Document
{
    $request = DocumentRequest::query()->create([
        'owner_id'   => User::factory()->create()->getKey(),
        'title'      => 'Ingestion recovery',
        'token_hash' => hash('sha256', bin2hex(random_bytes(32))),
        'expires_at' => now()->addDays(14),
    ]);
    $document = $request->items()->create(['label' => 'Identity', 'position' => 1])->document()->create([
        'storage_key'   => 'private/identity.pdf',
        'original_name' => 'identity.pdf',
        'mime_type'     => 'application/pdf',
        'size_bytes'    => 1024,
        'sha256'        => hash('sha256', 'pdf'),
        'uploaded_at'   => now(),
    ]);

    DB::table('document_ingestions')->insert([
        'document_id' => $document->getKey(),
        'status'      => 'pending',
        'attempts'    => 0,
        'generation'  => 1,
        'updated_at'  => now(),
        ...$ingestion,
    ]);

    return $document;
}

function ingestionOf(Document $document): object
{
    return DB::table('document_ingestions')->where('document_id', $document->getKey())->sole();
}

function runIngest(Document $document): void
{
    (new IngestDocumentJob($document->getKey()))->handle(app(AiServiceClient::class), app(AiDocumentFile::class));
}

function fakeIngest(int $status, string $code): void
{
    Http::fake(['http://ai:3001/v1/ingest*' => Http::response(['error' => ['code' => $code, 'message' => 'No.']], $status)]);
}

test('waits longer after each failed attempt and stops after the last', function (): void {
    fakeIngest(503, 'ai_unavailable');
    $document = ingestedDocument();

    foreach ([30, 120] as $index => $delay) {
        expect(fn () => runIngest($document))->toThrow(ApiException::class);
        expect(ingestionOf($document))
            ->status->toBe('pending')
            ->attempts->toBe($index + 1)
            ->error_code->toBe('ai_unavailable')
            ->and(now()->diffInSeconds(ingestionOf($document)->next_attempt_at))->toEqual($delay);

        // A duplicate job that comes early does nothing.
        runIngest($document);
        Http::assertSentCount($index + 1);

        $this->travel($delay)->seconds();
    }

    expect(fn () => runIngest($document))->toThrow(ApiException::class);
    expect(ingestionOf($document))->status->toBe('failed')->attempts->toBe(3);

    Queue::assertPushed(IngestDocumentJob::class, 2);
    Queue::assertPushed(IngestDocumentJob::class, fn (IngestDocumentJob $job): bool => $job->delay !== null);
});

test('calls the AI service once when the same job runs twice', function (): void {
    Http::fake(['http://ai:3001/v1/ingest*' => Http::response(['status' => 'ready', 'model' => 'm', 'indexVersion' => 'v'])]);
    $document = ingestedDocument();

    runIngest($document);
    runIngest($document);

    Http::assertSentCount(1);
    expect(ingestionOf($document))->status->toBe('ready')->attempts->toBe(1);
});

test('keeps its attempts while an earlier call still runs in the AI service', function (): void {
    fakeIngest(409, 'ingest_running');
    $document = ingestedDocument(['attempts' => 2]);

    runIngest($document);

    expect(ingestionOf($document))
        ->status->toBe('pending')
        ->attempts->toBe(2)
        ->error_code->toBe('ingest_running');
    Queue::assertPushed(IngestDocumentJob::class, 1);
});

test('fails at once when the daily AI budget is spent', function (): void {
    fakeIngest(429, 'ai_budget_exceeded');
    $document = ingestedDocument();

    runIngest($document);

    expect(ingestionOf($document))->status->toBe('failed')->error_code->toBe('ai_budget_exceeded');
    Queue::assertNothingPushed();
});

test('leaves a row alone that another job took over during the call', function (): void {
    $document = ingestedDocument();
    Http::fake(function () use ($document) {
        // The lease ran out and the scheduler moved the row on.
        DB::table('document_ingestions')->where('document_id', $document->getKey())->update(['generation' => 2, 'status' => 'pending']);

        return Http::response(['error' => ['code' => 'ai_unavailable']], 503);
    });

    expect(fn () => runIngest($document))->toThrow(ApiException::class);

    expect(ingestionOf($document))->status->toBe('pending')->generation->toBe(2)->error_code->toBeNull();
    Queue::assertNothingPushed();
});

test('requeues a pending ingestion whose job was lost, but not a recent one', function (): void {
    $lost   = ingestedDocument(['updated_at' => now()->subMinutes(10), 'next_attempt_at' => now()->subMinutes(8), 'attempts' => 1]);
    $recent = ingestedDocument(['updated_at' => now()->subMinutes(5)]);

    $this->artisan('ai:ingestions:retry')->assertSuccessful();
    // The next run a minute later must not queue it again.
    $this->travel(1)->minutes();
    $this->artisan('ai:ingestions:retry')->assertSuccessful();

    Queue::assertPushed(IngestDocumentJob::class, 1);
    Queue::assertPushed(IngestDocumentJob::class, fn (IngestDocumentJob $job): bool => $job->documentId === $lost->getKey());
    expect(ingestionOf($lost))->attempts->toBe(1)->next_attempt_at->toBeNull()
        ->and(ingestionOf($recent))->status->toBe('pending');
});

test('gives failed ingestions new attempts only when asked', function (): void {
    $document = ingestedDocument(['status' => 'failed', 'attempts' => 3, 'error_code' => 'ai_unavailable']);

    $this->artisan('ai:ingestions:retry')->assertSuccessful();
    expect(ingestionOf($document))->status->toBe('failed');

    $this->artisan('ai:ingestions:retry --failed')->assertSuccessful();
    expect(ingestionOf($document))->status->toBe('pending')->attempts->toBe(0)->generation->toBe(2)->error_code->toBeNull();
    Queue::assertPushed(IngestDocumentJob::class, 1);
});

test('marks ready documents the AI service lost as stale, and prepares them on the next question', function (): void {
    $kept    = ingestedDocument(['status' => 'ready', 'index_version' => 'v']);
    $lost    = ingestedDocument(['status' => 'ready', 'index_version' => 'v']);
    $pending = ingestedDocument();
    Http::fake(['http://ai:3001/v1/documents/missing' => Http::response(['missing' => [$lost->getKey()]])]);

    $this->artisan('ai:ingestions:reconcile')->assertSuccessful();

    expect(ingestionOf($kept))->status->toBe('ready')
        ->and(ingestionOf($lost))->status->toBe('stale')->error_code->toBe('chunks_missing')->index_version->toBeNull();
    Http::assertSent(fn (ClientRequest $request): bool => collect($request['documentIds'])->sort()->values()->all()
        === collect([$kept->getKey(), $lost->getKey()])->sort()->values()->all());
    Queue::assertNothingPushed();

    $item = $lost->requestItem;
    app(EnableDocumentAssistant::class)->handle($item->request->owner, $item->request->getKey(), $item->getKey());

    expect(ingestionOf($lost))->status->toBe('pending')->generation->toBe(2)
        ->and(ingestionOf($pending))->status->toBe('pending');
    Queue::assertPushed(IngestDocumentJob::class, 1);
});

test('changes nothing when the AI service cannot be asked', function (): void {
    $document = ingestedDocument(['status' => 'ready']);
    Http::fake(['http://ai:3001/*' => Http::response(null, 503)]);

    $this->artisan('ai:ingestions:reconcile')->assertFailed();

    expect(ingestionOf($document))->status->toBe('ready');
});

test('shows ingestions by status and error', function (): void {
    ingestedDocument(['status' => 'failed', 'error_code' => 'ai_unavailable']);

    $this->artisan('ai:ingestions:status')
        ->expectsOutputToContain('ai_unavailable')
        ->expectsOutputToContain('ai:ingestions:retry --failed')
        ->assertSuccessful();
});

test('shows the stages of one document', function (): void {
    $document = ingestedDocument(['status' => 'failed', 'attempts' => 3]);
    Http::fake(['http://ai:3001/v1/documents/*/ingestions' => Http::response(['ingestions' => [[
        'indexVersion' => 'openai/small@1536/p1',
        'stage'        => 'embed',
        'status'       => 'failed',
        'attempts'     => 3,
        'readMs'       => 4321,
        'embedMs'      => 12,
        'errorCode'    => 'ai_unavailable',
    ]]])]);

    $this->artisan('ai:ingestions:status', ['document' => $document->getKey()])
        ->expectsOutputToContain('4321')
        ->assertSuccessful();

    $this->artisan('ai:ingestions:status', ['document' => 'unknown'])->assertFailed();
});
