<?php

declare(strict_types=1);

namespace App\Assistant\Jobs;

use App\Assistant\Services\AiDocumentFile;
use App\Assistant\Services\AiIndexMigration;
use App\Assistant\Services\AiServiceClient;
use App\Exceptions\ApiException;
use App\Models\Document;
use App\Models\DocumentRequest;
use App\Models\RequestItem;
use App\Models\User;
use Illuminate\Bus\Queueable;
use Illuminate\Contracts\Queue\ShouldQueue;
use Illuminate\Database\Query\Builder;
use Illuminate\Foundation\Bus\Dispatchable;
use Illuminate\Queue\InteractsWithQueue;
use Illuminate\Queue\SerializesModels;
use Illuminate\Support\Facades\DB;
use RuntimeException;
use Throwable;

/**
 * Write one ready document into the index version a migration is
 * building. The search index in use is never touched, and the call is
 * safe to repeat. The job first sends only the document's id and file
 * checksum: the AI service re-embeds the text it already holds from that
 * file, or answers `file_needed`, and only then does the API read the
 * file from storage and send it. The AI service never fetches a file.
 * Retries are driven by `ai:index:migrate`, not the queue.
 */
final class ReembedDocumentJob implements ShouldQueue
{
    use Dispatchable;
    use InteractsWithQueue;
    use Queueable;
    use SerializesModels;

    public int $tries = 1;

    /** Above the client's ingest timeout, below the queue's retry_after. */
    public int $timeout = 260;

    public function __construct(
        public readonly string $documentId,
        public readonly string $indexVersion,
    ) {
        $this->onQueue('ai');
    }

    public function handle(AiServiceClient $client, AiDocumentFile $files): void
    {
        /** @var array{document: Document, owner: User, requestId: string, generation: int, attempt: int}|null $claim */
        $claim = DB::transaction(function (): ?array {
            $row = $this->row()->lockForUpdate()->first();

            if (
                $row                                                   === null
                || in_array($row->status, ['pending', 'queued'], true) === false
                || $row->attempts >= AiIndexMigration::MAX_ATTEMPTS
            ) {
                return null;
            }

            $ingestion = DB::table('document_ingestions')->where('document_id', $this->documentId)->first();
            $document  = Document::query()->with('requestItem.request.owner')->find($this->documentId);

            /** @var RequestItem|null $item */
            $item = $document?->requestItem;
            /** @var DocumentRequest|null $documentRequest */
            $documentRequest = $item?->request;
            /** @var User|null $owner */
            $owner = $documentRequest?->owner;

            // Not ready any more, such as a retry in progress: the migration
            // picks the document up again once it is ready.
            if ($ingestion?->status !== 'ready' || ($document instanceof Document) === false || ($owner instanceof User) === false) {
                $this->row()->delete();

                return null;
            }

            $attempt    = $row->attempts + 1;
            $generation = (int) $ingestion->generation;

            $this->row()->update([
                'status'      => 'processing',
                'attempts'    => $attempt,
                'generation'  => $generation,
                'error_code'  => null,
                'lease_until' => now()->addMinutes(15),
                'updated_at'  => now(),
            ]);

            return [
                'document'   => $document,
                'owner'      => $owner,
                'requestId'  => (string) $documentRequest->getKey(),
                'generation' => $generation,
                'attempt'    => $attempt,
            ];
        });

        if ($claim === null) {
            return;
        }

        $document = $claim['document'];
        $owner    = $claim['owner'];

        $file = null;

        try {
            $fields = [
                'documentId'   => $this->documentId,
                'requestId'    => $claim['requestId'],
                'ownerId'      => (string) $owner->getKey(),
                'generation'   => $claim['generation'],
                'checksum'     => $document->sha256,
                'indexVersion' => $this->indexVersion,
            ];

            $result = $client->reembed($fields);

            if (($result['status'] ?? null) === 'file_needed') {
                $file   = $files->open($document);
                $result = $client->ingest([
                    ...$fields,
                    'mimeType' => $document->mime_type,
                    'maxBytes' => $owner->effectivePlan()->maxFileSizeBytes(),
                ], $file);
            }

            $status = $result['status'] ?? null;

            if ($status === 'superseded') {
                // A newer generation or a delete: nothing to keep for this one.
                $this->claimed($claim['generation'])->delete();

                return;
            }

            if (in_array($status, ['ready', 'unsupported'], true) === false) {
                throw new RuntimeException('AI service returned an invalid ingestion status.');
            }

            $this->claimed($claim['generation'])->update([
                'status'      => 'done',
                'lease_until' => null,
                'updated_at'  => now(),
            ]);
        } catch (ApiException $apiException) {
            if (in_array($apiException->errorCode, ['index_retired', 'index_not_configured'], true)) {
                // The settings moved on to another version; this row is moot.
                $this->claimed($claim['generation'])->delete();

                return;
            }

            if (in_array($apiException->errorCode, ['ai_budget_exceeded', 'ingest_running'], true)) {
                // Today's AI budget is spent, or an earlier call still runs
                // there: wait without using an attempt.
                $this->row()->where('status', 'processing')->update([
                    'status'      => 'pending',
                    'attempts'    => $claim['attempt'] - 1,
                    'error_code'  => $apiException->errorCode,
                    'lease_until' => null,
                    'updated_at'  => now(),
                ]);

                return;
            }

            $this->release($claim['attempt']);

            throw $apiException;
        } catch (Throwable $throwable) {
            $this->release($claim['attempt']);

            throw $throwable;
        } finally {
            $file?->close();
        }
    }

    /**
     * Hand the row back to the next migration run, or mark it failed after
     * the last attempt.
     */
    private function release(int $attempt): void
    {
        $this->row()
            ->where('status', 'processing')
            ->update([
                'status'      => $attempt >= AiIndexMigration::MAX_ATTEMPTS ? 'failed' : 'pending',
                'error_code'  => 'reembed_failed',
                'lease_until' => null,
                'updated_at'  => now(),
            ]);
    }

    private function row(): Builder
    {
        return DB::table('document_reembeddings')
            ->where('document_id', $this->documentId)
            ->where('index_version', $this->indexVersion);
    }

    /** The row, only while this job still holds its lease. */
    private function claimed(int $generation): Builder
    {
        return $this->row()
            ->where('status', 'processing')
            ->where('generation', $generation)
            ->where('lease_until', '>', now());
    }
}
