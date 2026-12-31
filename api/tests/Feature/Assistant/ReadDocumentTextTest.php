<?php

declare(strict_types=1);

use App\Assistant\Actions\ReadDocumentText;
use App\Assistant\Jobs\IngestDocumentJob;
use App\Exceptions\ApiException;
use App\Models\Document;
use App\Models\User;
use Database\Factories\DocumentRequestFactory;
use Illuminate\Http\Client\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Facades\Queue;

beforeEach(function (): void {
    config(['services.ai.url' => 'http://ai:3001', 'services.ai.token' => 'token']);
    Queue::fake();

    $this->owner   = User::factory()->create();
    $this->request = DocumentRequestFactory::new()->for($this->owner, 'owner')->create();
    uploadMcpDocument($this->request, 'Statement');
    $this->document = Document::query()->sole();
});

function ingested(Document $document, string $status): void
{
    DB::table('document_ingestions')->insert([
        'document_id' => $document->getKey(), 'status' => $status, 'attempts' => 1, 'generation' => 1, 'updated_at' => now(),
    ]);
}

/** The error code of a read, or null if it returned text. */
function readTextError(User $owner, Document $document): ?string
{
    try {
        app(ReadDocumentText::class)->handle($owner, $document, 1);
    } catch (ApiException $apiException) {
        return $apiException->errorCode;
    }

    return null;
}

it('returns the stored text of exactly this file', function (): void {
    ingested($this->document, 'ready');
    $text = ['pages' => [['page' => 1, 'text' => 'Balance: 1,250.00']], 'nextPosition' => 21];
    Http::fake(['ai:3001/v1/documents/text' => Http::response($text)]);

    expect(app(ReadDocumentText::class)->handle($this->owner, $this->document, 11))->toBe($text);

    Http::assertSent(fn (Request $sent): bool => $sent->data() === [
        'documentId' => $this->document->getKey(),
        'requestId'  => $this->request->getKey(),
        'ownerId'    => $this->owner->getKey(),
        'checksum'   => $this->document->sha256,
        'position'   => 11,
    ]);
});

it('prepares a file that has no text yet', function (?string $status): void {
    Http::fake();

    if ($status !== null) {
        ingested($this->document, $status);
    }

    expect(readTextError($this->owner, $this->document))->toBe('document_not_ready');
    Queue::assertPushed(IngestDocumentJob::class, 1);
    Http::assertNothingSent();
})->with(['never prepared' => [null], 'stale' => ['stale'], 'failed' => ['failed']]);

it('waits for a file that is being prepared', function (): void {
    ingested($this->document, 'processing');

    expect(readTextError($this->owner, $this->document))->toBe('document_not_ready');
    Queue::assertNothingPushed();
});

it('does not try an unreadable file again', function (): void {
    ingested($this->document, 'unsupported');

    expect(readTextError($this->owner, $this->document))->toBe('document_unsupported');
    Queue::assertNothingPushed();
});

it('prepares a file again when its text is no longer stored', function (): void {
    ingested($this->document, 'ready');
    Http::fake(['*' => Http::response(['error' => ['code' => 'text_not_found', 'message' => '']], 404)]);

    expect(readTextError($this->owner, $this->document))->toBe('document_not_ready');
    $this->assertDatabaseHas('document_ingestions', ['document_id' => $this->document->getKey(), 'status' => 'pending', 'generation' => 2]);
    Queue::assertPushed(IngestDocumentJob::class, 1);
});

it('keeps a ready file ready while the AI service is down', function (): void {
    ingested($this->document, 'ready');
    Http::fake(['*' => Http::response(status: 503)]);

    expect(readTextError($this->owner, $this->document))->toBe('ai_unavailable');
    $this->assertDatabaseHas('document_ingestions', ['document_id' => $this->document->getKey(), 'status' => 'ready']);
});
