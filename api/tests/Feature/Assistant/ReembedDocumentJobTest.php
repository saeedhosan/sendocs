<?php

declare(strict_types=1);

use App\Assistant\Jobs\ReembedDocumentJob;
use App\Assistant\Services\AiDocumentFile;
use App\Assistant\Services\AiIndexMigration;
use App\Assistant\Services\AiServiceClient;
use App\Exceptions\ApiException;
use App\Models\Document;
use App\Models\DocumentRequest;
use App\Models\User;
use Illuminate\Http\Client\Request as ClientRequest;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Facades\Storage;

const TARGET_INDEX = 'openai/text-embedding-3-large@1536/p1';

beforeEach(function (): void {
    config([
        'services.ai.url'   => 'http://ai:3001',
        'services.ai.token' => 'test-service-token',
    ]);

    $disk = Mockery::mock();
    $disk->shouldReceive('readStream')->with('private/file.pdf')->andReturnUsing(fn () => memoryStream('%PDF-1.7 file bytes'));
    Storage::shouldReceive('disk')->andReturn($disk);
});

/**
 * A ready document with a queued re-embedding row.
 *
 * @param  array<string, mixed>  $ingestion
 * @param  array<string, mixed>  $row
 */
function queuedReembedding(array $ingestion = [], array $row = []): Document
{
    $owner   = User::factory()->create();
    $request = DocumentRequest::query()->create([
        'owner_id'   => $owner->getKey(),
        'title'      => 'Re-embedding',
        'token_hash' => hash('sha256', bin2hex(random_bytes(32))),
        'expires_at' => now()->addDays(14),
    ]);
    $item     = $request->items()->create(['label' => 'Identity', 'position' => 1]);
    $document = $item->document()->create([
        'storage_key'   => 'private/file.pdf',
        'original_name' => 'file.pdf',
        'mime_type'     => 'application/pdf',
        'size_bytes'    => 1024,
        'sha256'        => hash('sha256', random_bytes(8)),
        'uploaded_at'   => now(),
    ]);

    DB::table('document_ingestions')->insert([
        'document_id'     => $document->getKey(),
        'status'          => 'ready',
        'attempts'        => 1,
        'generation'      => 3,
        'embedding_model' => 'openai/text-embedding-3-small',
        'index_version'   => 'openai/text-embedding-3-small@1536/p1',
        'updated_at'      => now(),
        ...$ingestion,
    ]);

    DB::table('document_reembeddings')->insert([
        'document_id'   => $document->getKey(),
        'index_version' => TARGET_INDEX,
        'status'        => 'queued',
        'attempts'      => 0,
        'lease_until'   => now()->addMinutes(15),
        'updated_at'    => now(),
        ...$row,
    ]);

    return $document;
}

function runReembedding(Document $document): void
{
    (new ReembedDocumentJob($document->getKey(), TARGET_INDEX))->handle(
        app(AiServiceClient::class),
        app(AiDocumentFile::class),
    );
}

function rowOf(Document $document): ?object
{
    return DB::table('document_reembeddings')->where('document_id', $document->getKey())->first();
}

test('re-embeds from the stored text without reading the file, and leaves the ingestion alone', function (): void {
    Http::fake(['*' => Http::response([
        'status' => 'ready', 'chunks' => 2, 'model' => 'openai/text-embedding-3-large', 'indexVersion' => TARGET_INDEX,
    ])]);

    $document = queuedReembedding();

    runReembedding($document);

    expect(rowOf($document))->status->toBe('done')->generation->toBe(3)->attempts->toBe(1)->lease_until->toBeNull();

    $ingestion = DB::table('document_ingestions')->where('document_id', $document->getKey())->first();

    expect($ingestion)->status->toBe('ready')
        ->embedding_model->toBe('openai/text-embedding-3-small')
        ->index_version->toBe('openai/text-embedding-3-small@1536/p1');

    // One JSON call with the id and checksum; the file is never sent.
    Http::assertSentCount(1);
    Http::assertSent(fn (ClientRequest $request): bool => $request->url() === 'http://ai:3001/v1/reembed'
        && $request->isJson()
        && $request['documentId']   === $document->getKey()
        && $request['generation']   === 3
        && $request['checksum']     === $document->sha256
        && $request['indexVersion'] === TARGET_INDEX
        && is_string($request['ownerId'])
        && is_string($request['requestId']));
});

test('sends the file only when the AI service needs it', function (): void {
    $sentBody = null;
    Http::fake(function (ClientRequest $request) use (&$sentBody) {
        if (str_starts_with($request->url(), 'http://ai:3001/v1/reembed')) {
            return Http::response(['status' => 'file_needed', 'chunks' => 0, 'model' => 'm', 'indexVersion' => TARGET_INDEX]);
        }

        $sentBody = $request->body();

        return Http::response(['status' => 'ready', 'chunks' => 2, 'model' => 'm', 'indexVersion' => TARGET_INDEX]);
    });

    $document = queuedReembedding();

    runReembedding($document);

    expect(rowOf($document))->status->toBe('done');

    Http::assertSentCount(2);
    Http::assertSent(fn (ClientRequest $request): bool => str_starts_with($request->url(), 'http://ai:3001/v1/ingest?')
        && queryOf($request)['documentId']                    === $document->getKey()
        && queryOf($request)['generation']                    === '3'
        && queryOf($request)['checksum']                      === $document->sha256
        && queryOf($request)['indexVersion']                  === TARGET_INDEX
        && array_key_exists('downloadUrl', queryOf($request)) === false);

    expect($sentBody)->toBe('%PDF-1.7 file bytes');
});

test('hands a failed attempt back to the next run, and fails after the last attempt', function (int $previousAttempts, string $expected): void {
    Http::fake(['*' => Http::response(['error' => ['code' => 'ai_unavailable', 'message' => 'Down.']], 503)]);

    $document = queuedReembedding(row: ['status' => 'pending', 'attempts' => $previousAttempts]);

    expect(fn () => runReembedding($document))->toThrow(ApiException::class);

    expect(rowOf($document))->status->toBe($expected)->error_code->toBe('reembed_failed')->lease_until->toBeNull();
})->with([
    'first attempt' => [0, 'pending'],
    'last attempt'  => [AiIndexMigration::MAX_ATTEMPTS - 1, 'failed'],
]);

test('drops the row when the document moved on or the settings changed', function (array $response, int $status): void {
    Http::fake(['*' => Http::response($response, $status)]);

    $document = queuedReembedding();

    runReembedding($document);

    expect(rowOf($document))->toBeNull();
})->with([
    'superseded'    => [['status' => 'superseded', 'chunks' => 0, 'model' => 'm', 'indexVersion' => TARGET_INDEX], 200],
    'index retired' => [['error' => ['code' => 'index_retired', 'message' => 'Retired.']], 409],
]);

test('waits for the next day without using an attempt when the AI budget is spent', function (): void {
    Http::fake(['*' => Http::response(['error' => ['code' => 'ai_budget_exceeded', 'message' => 'Spent.']], 429)]);

    $document = queuedReembedding(row: ['attempts' => 1]);

    runReembedding($document);

    expect(rowOf($document))->status->toBe('pending')->attempts->toBe(1)->error_code->toBe('ai_budget_exceeded');
});

test('does not call the AI service for a document that is not ready', function (): void {
    Http::fake();

    $document = queuedReembedding(['status' => 'pending']);

    runReembedding($document);

    expect(rowOf($document))->toBeNull();
    Http::assertNothingSent();
});

test('does nothing for a row another job holds or that is finished', function (string $status): void {
    Http::fake();

    $document = queuedReembedding(row: ['status' => $status]);

    runReembedding($document);

    expect(rowOf($document))->status->toBe($status);
    Http::assertNothingSent();
})->with(['processing', 'done', 'failed']);
