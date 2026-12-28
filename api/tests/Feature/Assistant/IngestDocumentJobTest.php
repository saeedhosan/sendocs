<?php

declare(strict_types=1);

use App\Assistant\Jobs\IngestDocumentJob;
use App\Assistant\Services\AiDocumentDownloadUrl;
use App\Assistant\Services\AiServiceClient;
use App\Exceptions\ApiException;
use App\Models\DocumentRequest;
use App\Models\User;
use Illuminate\Http\Client\Request as ClientRequest;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Facades\Storage;

test('ingests only an enabled document using a fresh signed URL and stores its ready state', function (): void {
    config([
        'services.ai.url'     => 'http://ai:3001',
        'services.ai.token'   => 'test-service-token',
        'filesystems.default' => 's3-browser',
    ]);

    $disk = Mockery::mock();
    $disk->shouldReceive('temporaryUrl')
        ->once()
        ->with('private/identity.pdf', Mockery::type(DateTimeInterface::class), Mockery::type('array'))
        ->andReturn('https://internal-storage.test/private/identity.pdf?signature=fresh');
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

    Http::fake([
        'http://ai:3001/v1/ingest' => Http::response([
            'status' => 'ready',
            'chunks' => 2,
            'model'  => 'test-embedding-model',
        ]),
    ]);

    (new IngestDocumentJob($document->getKey()))->handle(
        app(AiServiceClient::class),
        app(AiDocumentDownloadUrl::class),
    );

    $ingestion = DB::table('document_ingestions')->where('document_id', $document->getKey())->first();

    expect($ingestion->status)->toBe('ready')
        ->and($ingestion->attempts)->toBe(1)
        ->and($ingestion->generation)->toBe(1)
        ->and($ingestion->lease_until)->toBeNull()
        ->and($ingestion->embedding_model)->toBe('test-embedding-model');

    $requestId = $request->getKey();

    Http::assertSent(function (ClientRequest $request) use ($document, $owner, $requestId): bool {
        $payload = $request->data();

        return $request->url()                  === 'http://ai:3001/v1/ingest'
            && ($payload['documentId'] ?? null) === $document->getKey()
            && ($payload['ownerId'] ?? null)    === $owner->getKey()
            && ($payload['requestId'] ?? null)  === $requestId
            && ($payload['maxBytes'] ?? null)   === $owner->effectivePlan()->maxFileSizeBytes()
            && is_string($payload['downloadUrl'] ?? null)
            && $payload['downloadUrl']                  === 'https://internal-storage.test/private/identity.pdf?signature=fresh'
            && array_key_exists('storageKey', $payload) === false;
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
        app(AiDocumentDownloadUrl::class),
    );

    Http::assertNothingSent();
});

test('keeps a failed ingestion pending until the last attempt marks it failed', function (int $previousAttempts, string $expectedStatus): void {
    config([
        'services.ai.url'     => 'http://ai:3001',
        'services.ai.token'   => 'test-service-token',
        'filesystems.default' => 'local',
    ]);
    Storage::fake('local');
    Http::fake(['http://ai:3001/v1/ingest' => Http::response(['error' => ['code' => 'ai_unavailable']], 503)]);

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
        app(AiDocumentDownloadUrl::class),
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

test('fails an ingestion at once when the AI budget is used up', function (): void {
    config([
        'services.ai.url'     => 'http://ai:3001',
        'services.ai.token'   => 'test-service-token',
        'filesystems.default' => 'local',
    ]);
    Storage::fake('local');
    Http::fake(['http://ai:3001/v1/ingest' => Http::response(['error' => ['code' => 'ai_budget_exceeded']], 429)]);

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
        'attempts'    => 0,
        'generation'  => 1,
        'updated_at'  => now(),
    ]);

    (new IngestDocumentJob($document->getKey()))->handle(
        app(AiServiceClient::class),
        app(AiDocumentDownloadUrl::class),
    );

    $ingestion = DB::table('document_ingestions')->where('document_id', $document->getKey())->first();

    expect($ingestion->status)->toBe('failed')
        ->and($ingestion->error_code)->toBe('ai_budget_exceeded')
        ->and($ingestion->lease_until)->toBeNull();

    Http::assertSentCount(1);
});
