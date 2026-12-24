<?php

declare(strict_types=1);

use App\Assistant\Services\AiDeletionOutbox;
use Illuminate\Http\Client\Request;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Http;

beforeEach(function (): void {
    config([
        'services.ai.url'   => 'http://ai:3001',
        'services.ai.token' => 'test-service-token',
    ]);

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

    Http::fake(['*' => Http::response(null, 204)]);

    expect($this->outbox->processBatch())->toBe(3)
        ->and(DB::table('ai_deletion_outbox')->count())->toBe(0);

    Http::assertSentCount(3);
    Http::assertSent(fn (Request $request): bool => $request->url() === 'http://ai:3001/v1/documents/'.$documentId);
    Http::assertSent(fn (Request $request): bool => $request->url() === 'http://ai:3001/v1/requests/'.$requestId);
    Http::assertSent(fn (Request $request): bool => $request->url() === 'http://ai:3001/v1/owners/'.$ownerId);
});

test('keeps failed deletions and retries them after one minute', function (): void {
    $this->freezeTime();

    $targetId = '00000000-0000-4000-8000-000000000001';

    $this->outbox->enqueue('document', $targetId);

    Http::fake(['*' => Http::response(['error' => ['code' => 'internal_error']], 500)]);

    expect($this->outbox->processBatch())->toBe(0);

    $entry = DB::table('ai_deletion_outbox')->first();

    expect($entry)->not->toBeNull()
        ->and($entry->attempts)->toBe(1)
        ->and(Carbon::parse($entry->next_attempt_at)->getTimestamp())
        ->toBe(now()->addMinute()->getTimestamp());

    Http::assertSentCount(1);
});

test('does not process deletions before their retry time', function (): void {
    $targetId = '00000000-0000-4000-8000-000000000001';

    $this->outbox->enqueue('owner', $targetId);
    DB::table('ai_deletion_outbox')->update(['next_attempt_at' => now()->addMinute()]);

    Http::fake(['*' => Http::response(null, 204)]);

    expect($this->outbox->processBatch())->toBe(0)
        ->and(DB::table('ai_deletion_outbox')->count())->toBe(1);

    Http::assertNothingSent();
});
