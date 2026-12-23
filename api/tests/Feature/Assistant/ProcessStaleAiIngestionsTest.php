<?php

declare(strict_types=1);

use App\Assistant\Jobs\IngestDocumentJob;
use App\Models\DocumentRequest;
use App\Models\User;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Queue;

test('requeues an expired ingestion lease with a new generation', function (): void {
    Queue::fake();

    $owner   = User::factory()->create();
    $request = DocumentRequest::query()->create([
        'owner_id'   => $owner->getKey(),
        'title'      => 'Expired AI lease',
        'token_hash' => hash('sha256', bin2hex(random_bytes(32))),
        'expires_at' => now()->addDays(14),
    ]);
    $item     = $request->items()->create(['label' => 'Identity', 'position' => 1]);
    $document = $item->document()->create([
        'storage_key'   => 'private/expired.pdf',
        'original_name' => 'expired.pdf',
        'mime_type'     => 'application/pdf',
        'size_bytes'    => 1024,
        'sha256'        => hash('sha256', 'expired'),
        'uploaded_at'   => now(),
    ]);

    DB::table('document_ingestions')->insert([
        'document_id' => $document->getKey(),
        'status'      => 'processing',
        'attempts'    => 1,
        'generation'  => 4,
        'lease_until' => now()->subMinute(),
        'updated_at'  => now(),
    ]);

    test()->artisan('ai:ingestions:retry')->assertSuccessful();

    $ingestion = DB::table('document_ingestions')->where('document_id', $document->getKey())->first();

    expect($ingestion->status)->toBe('pending')
        ->and($ingestion->attempts)->toBe(1)
        ->and($ingestion->generation)->toBe(5)
        ->and($ingestion->lease_until)->toBeNull();

    Queue::assertPushed(
        IngestDocumentJob::class,
        fn (IngestDocumentJob $job): bool => $job->documentId === $document->getKey(),
    );
});

test('marks an expired ingestion failed after the maximum attempts', function (): void {
    Queue::fake();

    $owner   = User::factory()->create();
    $request = DocumentRequest::query()->create([
        'owner_id'   => $owner->getKey(),
        'title'      => 'Exhausted AI lease',
        'token_hash' => hash('sha256', bin2hex(random_bytes(32))),
        'expires_at' => now()->addDays(14),
    ]);
    $item     = $request->items()->create(['label' => 'Identity', 'position' => 1]);
    $document = $item->document()->create([
        'storage_key'   => 'private/exhausted.pdf',
        'original_name' => 'exhausted.pdf',
        'mime_type'     => 'application/pdf',
        'size_bytes'    => 1024,
        'sha256'        => hash('sha256', 'exhausted'),
        'uploaded_at'   => now(),
    ]);

    DB::table('document_ingestions')->insert([
        'document_id' => $document->getKey(),
        'status'      => 'processing',
        'attempts'    => IngestDocumentJob::MAX_ATTEMPTS,
        'generation'  => 4,
        'lease_until' => now()->subMinute(),
        'updated_at'  => now(),
    ]);

    test()->artisan('ai:ingestions:retry')->assertSuccessful();

    expect(DB::table('document_ingestions')->where('document_id', $document->getKey())->value('status'))
        ->toBe('failed');

    Queue::assertNothingPushed();
});
