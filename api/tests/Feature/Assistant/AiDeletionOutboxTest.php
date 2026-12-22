<?php

declare(strict_types=1);

use App\Assistant\Services\AiDeletionOutbox;
use App\Assistant\Services\AiServiceClient;
use Illuminate\Support\Facades\DB;

beforeEach(function (): void {
    $this->outbox = app(AiDeletionOutbox::class);
});

test('records a deletion for delivery', function (): void {
    $targetId = '00000000-0000-4000-8000-000000000001';

    $this->outbox->enqueue('document', $targetId);

    $entry = DB::table('ai_deletion_outbox')->first();

    expect($entry)->not->toBeNull()
        ->and($entry->scope)->toBe('document')
        ->and($entry->target_id)->toBe($targetId)
        ->and($entry->attempts)->toBe(0)
        ->and($entry->next_attempt_at)->not->toBeNull();
});

test('delivers each deletion to its matching AI endpoint and removes successful rows', function (): void {
    $documentId = '00000000-0000-4000-8000-000000000001';
    $requestId  = '00000000-0000-4000-8000-000000000002';
    $ownerId    = '00000000-0000-4000-8000-000000000003';

    $this->outbox->enqueue('document', $documentId);
    $this->outbox->enqueue('request', $requestId);
    $this->outbox->enqueue('owner', $ownerId);

    $client = Mockery::mock(AiServiceClient::class);
    $client->shouldReceive('deleteDocument')->once()->with($documentId);
    $client->shouldReceive('deleteRequest')->once()->with($requestId);
    $client->shouldReceive('deleteOwner')->once()->with($ownerId);
    app()->instance(AiServiceClient::class, $client);

    expect($this->outbox->processBatch())->toBe(3)
        ->and(DB::table('ai_deletion_outbox')->count())->toBe(0);
});

test('keeps failed deletions and retries them after one minute', function (): void {
    $targetId = '00000000-0000-4000-8000-000000000001';

    $this->outbox->enqueue('document', $targetId);

    $client = Mockery::mock(AiServiceClient::class);
    $client->shouldReceive('deleteDocument')
        ->once()
        ->with($targetId)
        ->andThrow(new RuntimeException('AI service unavailable.'));
    app()->instance(AiServiceClient::class, $client);

    expect($this->outbox->processBatch())->toBe(0);

    $entry = DB::table('ai_deletion_outbox')->first();

    expect($entry)->not->toBeNull()
        ->and($entry->attempts)->toBe(1)
        ->and(\Illuminate\Support\Carbon::parse($entry->next_attempt_at)->equalTo(now()->addMinute()))->toBeTrue();
});

test('does not process deletions before their retry time', function (): void {
    $targetId = '00000000-0000-4000-8000-000000000001';

    $this->outbox->enqueue('owner', $targetId);
    DB::table('ai_deletion_outbox')->update(['next_attempt_at' => now()->addMinute()]);

    $client = Mockery::mock(AiServiceClient::class);
    $client->shouldNotReceive('deleteOwner');
    app()->instance(AiServiceClient::class, $client);

    expect($this->outbox->processBatch())->toBe(0)
        ->and(DB::table('ai_deletion_outbox')->count())->toBe(1);
});
