<?php

declare(strict_types=1);

use App\Assistant\Jobs\ReembedDocumentJob;
use App\Assistant\Services\AiIndexMigration;
use App\Models\Document;
use App\Models\DocumentRequest;
use App\Models\User;
use Illuminate\Http\Client\Request as ClientRequest;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Facades\Queue;

const OLD_INDEX = 'openai/text-embedding-3-small@1536/p1';
const NEW_INDEX = 'openai/text-embedding-3-large@1536/p1';

beforeEach(function (): void {
    config([
        'services.ai.url'   => 'http://ai:3001',
        'services.ai.token' => 'test-service-token',
    ]);

    Queue::fake();
});

/**
 * The AI service's index state, and how it answers a switch.
 *
 * @param  array<string, mixed>|null  $activate
 */
function fakeIndex(string $active, string $target, int $activateStatus = 200, ?array $activate = null): void
{
    Http::fake([
        'http://ai:3001/v1/index' => Http::response([
            'active'    => ['id' => $active],
            'target'    => ['id' => $target],
            'migrating' => $active !== $target,
            'documents' => ['active' => 3, 'target' => 1, 'missing' => 2],
        ]),
        'http://ai:3001/v1/index/activate' => Http::response(
            $activate ?? ['active' => ['id' => $target], 'target' => ['id' => $target]],
            $activateStatus,
        ),
        'http://ai:3001/v1/index/prune' => Http::response(null, 204),
    ]);
}

/**
 * A document with an ingestion row.
 *
 * @param  array<string, mixed>  $ingestion
 */
function documentWithIngestion(array $ingestion = []): Document
{
    $owner   = User::factory()->create();
    $request = DocumentRequest::query()->create([
        'owner_id'   => $owner->getKey(),
        'title'      => 'Index migration',
        'token_hash' => hash('sha256', bin2hex(random_bytes(32))),
        'expires_at' => now()->addDays(14),
    ]);
    $item     = $request->items()->create(['label' => 'Identity', 'position' => 1]);
    $document = $item->document()->create([
        'storage_key'   => 'private/'.bin2hex(random_bytes(4)).'.pdf',
        'original_name' => 'identity.pdf',
        'mime_type'     => 'application/pdf',
        'size_bytes'    => 1024,
        'sha256'        => hash('sha256', random_bytes(8)),
        'uploaded_at'   => now(),
    ]);

    DB::table('document_ingestions')->insert([
        'document_id'   => $document->getKey(),
        'status'        => 'ready',
        'attempts'      => 1,
        'generation'    => 1,
        'index_version' => OLD_INDEX,
        'updated_at'    => now(),
        ...$ingestion,
    ]);

    return $document;
}

/**
 * @param  array<string, mixed>  $attributes
 */
function reembedding(Document $document, array $attributes = []): void
{
    DB::table('document_reembeddings')->insert([
        'document_id'   => $document->getKey(),
        'index_version' => NEW_INDEX,
        'status'        => 'done',
        'attempts'      => 1,
        'generation'    => 1,
        'updated_at'    => now(),
        ...$attributes,
    ]);
}

function reembeddingOf(Document $document, string $version = NEW_INDEX): ?object
{
    return DB::table('document_reembeddings')
        ->where('document_id', $document->getKey())
        ->where('index_version', $version)
        ->first();
}

function activateWasSent(): bool
{
    return Http::recorded(fn (ClientRequest $request): bool => str_ends_with($request->url(), '/v1/index/activate'))->isNotEmpty();
}

test('plans and queues every ready document for the new index, and keeps serving the old one', function (): void {
    fakeIndex(OLD_INDEX, NEW_INDEX);

    $ready       = [documentWithIngestion(), documentWithIngestion(), documentWithIngestion()];
    $notReady    = documentWithIngestion(['status' => 'failed']);
    $unsupported = documentWithIngestion(['status' => 'unsupported']);

    test()->artisan('ai:index:migrate')
        ->expectsOutputToContain('Migrating the AI index to '.NEW_INDEX.': 0 done, 3 to do, 0 failed; queued 3.')
        ->assertSuccessful();

    foreach ($ready as $document) {
        expect(reembeddingOf($document))->status->toBe('queued');

        Queue::assertPushed(
            ReembedDocumentJob::class,
            fn (ReembedDocumentJob $job): bool => $job->documentId === $document->getKey() && $job->indexVersion === NEW_INDEX,
        );
    }

    expect(reembeddingOf($notReady))->toBeNull()
        ->and(reembeddingOf($unsupported))->toBeNull()
        ->and(activateWasSent())->toBeFalse();
});

test('resumes where it stopped: finished documents are skipped and a newer generation is planned again', function (): void {
    fakeIndex(OLD_INDEX, NEW_INDEX);

    $finished = documentWithIngestion();
    reembedding($finished);

    $changed = documentWithIngestion(['generation' => 2]);
    reembedding($changed);

    $waiting = documentWithIngestion();
    reembedding($waiting, ['status' => 'pending', 'generation' => null]);

    app(AiIndexMigration::class)->run();

    expect(reembeddingOf($finished)->status)->toBe('done')
        ->and(reembeddingOf($changed)->status)->toBe('queued')
        ->and(reembeddingOf($waiting)->status)->toBe('queued');

    Queue::assertPushed(ReembedDocumentJob::class, 2);
    Queue::assertNotPushed(ReembedDocumentJob::class, fn (ReembedDocumentJob $job): bool => $job->documentId === $finished->getKey());
});

test('keeps at most one batch in flight', function (): void {
    fakeIndex(OLD_INDEX, NEW_INDEX);

    $running = documentWithIngestion();
    reembedding($running, ['status' => 'processing', 'lease_until' => now()->addMinutes(10)]);
    documentWithIngestion();

    $result = app(AiIndexMigration::class)->run();

    // One running, one queued: both count toward the batch.
    expect($result['dispatched'])->toBe(1)
        ->and(reembeddingOf($running)->status)->toBe('processing');
});

test('hands back an expired lease and fails a document after the last attempt', function (): void {
    fakeIndex(OLD_INDEX, NEW_INDEX);

    $retry = documentWithIngestion();
    reembedding($retry, ['status' => 'processing', 'attempts' => 1, 'lease_until' => now()->subMinute()]);

    $exhausted = documentWithIngestion();
    reembedding($exhausted, ['status' => 'processing', 'attempts' => AiIndexMigration::MAX_ATTEMPTS, 'lease_until' => now()->subMinute()]);

    app(AiIndexMigration::class)->run();

    expect(reembeddingOf($retry))->status->toBe('queued')->attempts->toBe(1)
        ->and(reembeddingOf($exhausted))->status->toBe('failed')->error_code->toBe('reembed_failed')
        ->and(activateWasSent())->toBeFalse();

    test()->artisan('ai:index:migrate --retry-failed')->assertSuccessful();

    expect(reembeddingOf($exhausted))->status->toBe('queued')->attempts->toBe(0);
});

test('switches the index once every ready document is re-embedded', function (): void {
    fakeIndex(OLD_INDEX, NEW_INDEX);

    foreach ([documentWithIngestion(), documentWithIngestion()] as $document) {
        reembedding($document);
    }

    // Written straight to the new index by its own ingest.
    documentWithIngestion(['index_version' => NEW_INDEX]);

    test()->artisan('ai:index:migrate')
        ->expectsOutputToContain('Switched the AI index to '.NEW_INDEX.'.')
        ->assertSuccessful();

    Http::assertSent(fn (ClientRequest $request): bool => $request->url() === 'http://ai:3001/v1/index/activate'
        && $request->data()                                               === ['indexVersion' => NEW_INDEX]);
    Queue::assertNothingPushed();
});

test('does not switch while an ingest is writing', function (): void {
    fakeIndex(OLD_INDEX, NEW_INDEX);

    reembedding(documentWithIngestion());
    documentWithIngestion(['status' => 'processing', 'index_version' => null, 'lease_until' => now()->addMinutes(5)]);

    app(AiIndexMigration::class)->run();

    expect(activateWasSent())->toBeFalse();
});

test('keeps the old index and checks again when the service still finds documents missing', function (): void {
    fakeIndex(OLD_INDEX, NEW_INDEX, 409, [
        'error' => ['code' => 'index_incomplete', 'message' => 'The new index does not hold every document yet.', 'details' => ['missing' => 1]],
    ]);

    reembedding(documentWithIngestion());
    $direct = documentWithIngestion(['index_version' => NEW_INDEX]);

    $result = app(AiIndexMigration::class)->run();

    expect($result['switched'])->toBeFalse()
        ->and($result['active'])->toBe(OLD_INDEX)
        ->and(DB::table('document_ingestions')->where('document_id', $direct->getKey())->value('index_version'))->toBeNull();

    // The next run checks that document against the new index.
    app(AiIndexMigration::class)->run();

    expect(reembeddingOf($direct))->status->toBe('queued');
});

test('drops unfinished work for a version the settings moved away from, and keeps finished work', function (): void {
    fakeIndex(OLD_INDEX, OLD_INDEX);

    $finished = documentWithIngestion();
    reembedding($finished);
    $unfinished = documentWithIngestion();
    reembedding($unfinished, ['status' => 'pending']);

    app(AiIndexMigration::class)->run();

    expect(reembeddingOf($finished))->not->toBeNull()
        ->and(reembeddingOf($unfinished))->toBeNull()
        ->and(activateWasSent())->toBeFalse();
});

test('checks documents of unknown version once when the index is up to date', function (): void {
    fakeIndex(OLD_INDEX, OLD_INDEX);

    $known  = documentWithIngestion();
    $legacy = documentWithIngestion(['index_version' => null]);

    test()->artisan('ai:index:migrate')
        ->expectsOutputToContain('The AI index is up to date; queued 1 check(s).')
        ->assertSuccessful();

    expect(reembeddingOf($known, OLD_INDEX))->toBeNull()
        ->and(reembeddingOf($legacy, OLD_INDEX))->status->toBe('queued');
});

test('reports a failure without changing anything when the AI service is down', function (): void {
    Http::fake(['*' => Http::response(null, 503)]);

    documentWithIngestion();

    test()->artisan('ai:index:migrate')->assertFailed();

    expect(DB::table('document_reembeddings')->count())->toBe(0);
});

test('shows the migration progress', function (): void {
    fakeIndex(OLD_INDEX, NEW_INDEX);

    reembedding(documentWithIngestion());
    reembedding(documentWithIngestion(), ['status' => 'failed']);

    test()->artisan('ai:index:status')
        ->expectsTable(['', 'Value'], [
            ['Active version', OLD_INDEX],
            ['Target version', NEW_INDEX],
            ['Migrating', 'yes'],
            ['Documents in the active version', 3],
            ['Missing from the target', 2],
            ['Ready documents', 2],
            ['Re-embedded', 1],
            ['Waiting', 0],
            ['Running', 0],
            ['Failed', 1],
        ])
        ->assertSuccessful();
});

test('prunes a retired version and forgets its copies', function (): void {
    fakeIndex(NEW_INDEX, NEW_INDEX);

    $document = documentWithIngestion();
    DB::table('document_reembeddings')->insert([
        'document_id'   => $document->getKey(),
        'index_version' => OLD_INDEX,
        'status'        => 'done',
        'attempts'      => 1,
        'generation'    => 1,
        'updated_at'    => now(),
    ]);

    test()->artisan('ai:index:prune', ['version' => OLD_INDEX, '--force' => true])->assertSuccessful();

    Http::assertSent(fn (ClientRequest $request): bool => $request->url() === 'http://ai:3001/v1/index/prune'
        && $request->data()                                               === ['indexVersion' => OLD_INDEX]);

    expect(reembeddingOf($document, OLD_INDEX))->toBeNull()
        ->and(DB::table('document_ingestions')->where('document_id', $document->getKey())->value('index_version'))->toBeNull();
});
