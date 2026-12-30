<?php

declare(strict_types=1);

use App\Assistant\Jobs\IngestDocumentJob;
use App\Assistant\Services\AiDocumentFile;
use App\Assistant\Services\AiServiceClient;
use App\Exceptions\ApiException;
use App\Models\DocumentRequest;
use App\Models\User;
use Illuminate\Http\Client\Request as ClientRequest;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Facades\Storage;

test('sends the file of an enabled document from internal storage and stores its ready state', function (): void {
    config([
        'services.ai.url'     => 'http://ai:3001',
        'services.ai.token'   => 'test-service-token',
        'filesystems.default' => 's3-browser',
    ]);

    $disk = Mockery::mock();
    $disk->shouldReceive('readStream')
        ->once()
        ->with('private/identity.pdf')
        ->andReturn(memoryStream('%PDF-1.7 identity'));
    Storage::shouldReceive('disk')->once()->with('s3')->andReturn($disk);

    $owner   = User::factory()->create();
    $request = DocumentRequest::query()->create([
        'owner_id'   => $owner->getKey(),
        'title'      => 'AI ingestion',
        'token_hash' => hash('sha256', bin2hex(random_bytes(32))),
        'expires_at' => now()->addDays(14),
    ]);
    $item     = $request->items()->create(['label' => 'Identity', 'position' => 1]);
    $document = $item->document()->create([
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
    ]);

    // The job closes the file once the call returns, so read the body while it is sent.
    $sentBody = null;
    Http::fake(function (ClientRequest $request) use (&$sentBody) {
        $sentBody = $request->body();

        return Http::response([
            'status'       => 'ready',
            'chunks'       => 2,
            'model'        => 'test-embedding-model',
            'indexVersion' => 'test/test-embedding-model@1536/p1',
        ]);
    });

    (new IngestDocumentJob($document->getKey()))->handle(
        app(AiServiceClient::class),
        app(AiDocumentFile::class),
    );

    $ingestion = DB::table('document_ingestions')->where('document_id', $document->getKey())->first();

    expect($ingestion->status)->toBe('ready')
        ->and($ingestion->attempts)->toBe(1)
        ->and($ingestion->generation)->toBe(1)
        ->and($ingestion->lease_until)->toBeNull()
        ->and($ingestion->embedding_model)->toBe('test-embedding-model')
        ->and($ingestion->index_version)->toBe('test/test-embedding-model@1536/p1')
        ->and($sentBody)->toBe('%PDF-1.7 identity');

    $requestId = $request->getKey();

    Http::assertSent(function (ClientRequest $request) use ($document, $owner, $requestId): bool {
        $query = queryOf($request);

        return str_starts_with($request->url(), 'http://ai:3001/v1/ingest?')
            && $request->hasHeader('Content-Type', 'application/octet-stream')
            && ($query['documentId'] ?? null)          === $document->getKey()
            && ($query['ownerId'] ?? null)             === $owner->getKey()
            && ($query['requestId'] ?? null)           === $requestId
            && ($query['maxBytes'] ?? null)            === (string) $owner->effectivePlan()->maxFileSizeBytes()
            && ($query['checksum'] ?? null)            === $document->sha256
            && array_key_exists('downloadUrl', $query) === false
            && array_key_exists('storageKey', $query)  === false;
    });
});

test('does not call the AI service when no explicit ingestion record exists', function (): void {
    config([
        'services.ai.url'   => 'http://ai:3001',
        'services.ai.token' => 'test-service-token',
    ]);
    Http::fake();

    (new IngestDocumentJob('00000000-0000-4000-8000-000000000001'))->handle(
        app(AiServiceClient::class),
        app(AiDocumentFile::class),
    );

    Http::assertNothingSent();
});

test('keeps a failed ingestion pending until the last attempt marks it failed', function (int $previousAttempts, string $expectedStatus): void {
    config([
        'services.ai.url'     => 'http://ai:3001',
        'services.ai.token'   => 'test-service-token',
        'filesystems.default' => 'local',
    ]);
    Storage::fake('local')->put('private/identity.pdf', '%PDF-1.7 identity');
    Http::fake(['http://ai:3001/v1/ingest*' => Http::response(['error' => ['code' => 'ai_unavailable']], 503)]);

    $request = DocumentRequest::query()->create([
        'owner_id'   => User::factory()->create()->getKey(),
        'title'      => 'AI ingestion',
        'token_hash' => hash('sha256', bin2hex(random_bytes(32))),
        'expires_at' => now()->addDays(14),
    ]);
    $item     = $request->items()->create(['label' => 'Identity', 'position' => 1]);
    $document = $item->document()->create([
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
        'attempts'    => $previousAttempts,
        'generation'  => 1,
        'updated_at'  => now(),
    ]);

    expect(fn () => (new IngestDocumentJob($document->getKey()))->handle(
        app(AiServiceClient::class),
        app(AiDocumentFile::class),
    ))->toThrow(ApiException::class);

    $ingestion = DB::table('document_ingestions')->where('document_id', $document->getKey())->first();

    expect($ingestion->status)->toBe($expectedStatus)
        ->and($ingestion->error_code)->toBe('ingestion_failed')
        ->and($ingestion->attempts)->toBe($previousAttempts + 1)
        ->and($ingestion->lease_until)->toBeNull();

    Http::assertSentCount(1);
})->with([
    'first attempt' => [0, 'pending'],
    'last attempt'  => [IngestDocumentJob::MAX_ATTEMPTS - 1, 'failed'],
]);

test('counts a file missing from storage as a failed attempt without calling the AI service', function (): void {
    config([
        'services.ai.url'     => 'http://ai:3001',
        'services.ai.token'   => 'test-service-token',
        'filesystems.default' => 'local',
    ]);
    Storage::fake('local');
    Http::fake();

    $request = DocumentRequest::query()->create([
        'owner_id'   => User::factory()->create()->getKey(),
        'title'      => 'AI ingestion',
        'token_hash' => hash('sha256', bin2hex(random_bytes(32))),
        'expires_at' => now()->addDays(14),
    ]);
    $item     = $request->items()->create(['label' => 'Identity', 'position' => 1]);
    $document = $item->document()->create([
        'storage_key'   => 'private/missing.pdf',
        'original_name' => 'missing.pdf',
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
    ]);

    expect(fn () => (new IngestDocumentJob($document->getKey()))->handle(
        app(AiServiceClient::class),
        app(AiDocumentFile::class),
    ))->toThrow(RuntimeException::class);

    $ingestion = DB::table('document_ingestions')->where('document_id', $document->getKey())->first();

    expect($ingestion->status)->toBe('pending')
        ->and($ingestion->error_code)->toBe('ingestion_failed')
        ->and($ingestion->attempts)->toBe(1);

    Http::assertNothingSent();
});
