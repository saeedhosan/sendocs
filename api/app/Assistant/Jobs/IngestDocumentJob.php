<?php

declare(strict_types=1);

namespace App\Assistant\Jobs;

use App\Assistant\Services\AiDocumentFile;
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
use Illuminate\Support\Facades\Date;
use Illuminate\Support\Facades\DB;
use Psr\Http\Message\StreamInterface;
use RuntimeException;
use Throwable;

/**
 * Send one enabled document to the AI service and store its status.
 *
 * Retries live in the `document_ingestions` row, not the queue: a failed
 * attempt sets `next_attempt_at` and queues a delayed job, and
 * `ai:ingestions:retry` recovers a job that was lost. After `MAX_ATTEMPTS`
 * the row is `failed` until the owner or an operator retries it. The call
 * is safe to repeat: the AI service skips the work it already finished.
 */
final class IngestDocumentJob implements ShouldQueue
{
    use Dispatchable;
    use InteractsWithQueue;
    use Queueable;
    use SerializesModels;

    public const int MAX_ATTEMPTS = 3;

    /** Seconds to wait after each failed attempt but the last. */
    private const array BACKOFF = [30, 120];

    /** Seconds to wait while the AI service still runs an earlier call. */
    private const int RUNNING_DELAY = 60;

    public int $tries = 1;

    /** Above the client's ingest timeout, below the queue's retry_after. */
    public int $timeout = 260;

    public function __construct(public readonly string $documentId)
    {
        $this->onQueue('ai');
    }

    public function handle(AiServiceClient $client, AiDocumentFile $files): void
    {
        /** @var array{document: Document, owner: User, requestId: string, generation: int, attempt: int}|null $claim */
        $claim = DB::transaction(function (): ?array {
            $ingestion = DB::table('document_ingestions')
                ->where('document_id', $this->documentId)
                ->lockForUpdate()
                ->first();

            if (
                $ingestion                                                  === null
                || in_array($ingestion->status, ['pending', 'stale'], true) === false
                || $ingestion->attempts >= self::MAX_ATTEMPTS
                || ($ingestion->next_attempt_at !== null && Date::parse($ingestion->next_attempt_at)->isFuture())
            ) {
                return null;
            }

            $document = Document::query()
                ->with('requestItem.request.owner')
                ->find($this->documentId);

            if (($document instanceof Document) === false) {
                return null;
            }

            /** @var RequestItem|null $item */
            $item = $document->requestItem;
            /** @var DocumentRequest|null $documentRequest */
            $documentRequest = $item?->request;
            /** @var User|null $owner */
            $owner = $documentRequest?->owner;

            if (($documentRequest instanceof DocumentRequest) === false || ($owner instanceof User) === false) {
                return null;
            }

            $attempt    = $ingestion->attempts + 1;
            $generation = (int) $ingestion->generation;

            DB::table('document_ingestions')
                ->where('document_id', $this->documentId)
                ->where('generation', $ingestion->generation)
                ->update([
                    'status'          => 'processing',
                    'attempts'        => $attempt,
                    'generation'      => $generation,
                    'lease_until'     => now()->addMinutes(15),
                    'next_attempt_at' => null,
                    'updated_at'      => now(),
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

        /** @var Document $document */
        $document = $claim['document'];
        /** @var User $owner */
        $owner = $claim['owner'];

        $file = null;

        try {
            $file   = $files->open($document);
            $result = $client->ingest([
                'documentId' => $this->documentId,
                'requestId'  => $claim['requestId'],
                'ownerId'    => (string) $owner->getKey(),
                'generation' => $claim['generation'],
                'checksum'   => $document->sha256,
                'mimeType'   => $document->mime_type,
                'maxBytes'   => $owner->effectivePlan()->maxFileSizeBytes(),
            ], $file);

            $status = $result['status'] ?? null;

            if ($status === 'superseded') {
                return;
            }

            if (in_array($status, ['ready', 'unsupported'], true) === false) {
                throw new RuntimeException('AI service returned an invalid ingestion status.');
            }

            $this->claimed($claim['generation'])
                ->update([
                    'status'          => $status,
                    'error_code'      => is_string($result['errorCode'] ?? null) ? $result['errorCode'] : null,
                    'embedding_model' => is_string($result['model'] ?? null) ? $result['model'] : null,
                    'index_version'   => is_string($result['indexVersion'] ?? null) ? $result['indexVersion'] : null,
                    'lease_until'     => null,
                    'updated_at'      => now(),
                ]);
        } catch (ApiException $apiException) {
            if ($apiException->errorCode === 'ingest_running') {
                // An earlier call still runs there, for as long as its own
                // lease: ask again later without using an attempt.
                $this->retryLater($claim['generation'], $claim['attempt'] - 1, self::RUNNING_DELAY, 'ingest_running');

                return;
            }

            if ($apiException->errorCode === 'ai_budget_exceeded') {
                // Today's AI budget is spent, so a retry in minutes cannot help.
                $this->markFailed($claim['generation'], 'ai_budget_exceeded');

                return;
            }

            $this->retryOrFail($claim, $apiException->errorCode);

            throw $apiException;
        } catch (Throwable $throwable) {
            $this->retryOrFail($claim, $file instanceof StreamInterface ? 'ingestion_failed' : 'file_unreadable');

            throw $throwable;
        } finally {
            $file?->close();
        }
    }

    public function failed(Throwable $exception): void
    {
        DB::table('document_ingestions')
            ->where('document_id', $this->documentId)
            ->where('attempts', '>=', self::MAX_ATTEMPTS)
            ->whereIn('status', ['pending', 'processing'])
            ->update([
                'status'      => 'failed',
                'error_code'  => 'ingestion_failed',
                'lease_until' => null,
                'updated_at'  => now(),
            ]);
    }

    /**
     * Queue the next attempt after its backoff, or mark the row failed
     * after the last one.
     *
     * @param  array{generation: int, attempt: int, ...}  $claim
     */
    private function retryOrFail(array $claim, string $errorCode): void
    {
        if ($claim['attempt'] >= self::MAX_ATTEMPTS) {
            $this->markFailed($claim['generation'], $errorCode);

            return;
        }

        $this->retryLater($claim['generation'], $claim['attempt'], self::BACKOFF[$claim['attempt'] - 1], $errorCode);
    }

    private function retryLater(int $generation, int $attempts, int $delay, string $errorCode): void
    {
        $nextAttemptAt = now()->addSeconds($delay);

        $released = $this->claimed($generation)->update([
            'status'          => 'pending',
            'attempts'        => $attempts,
            'error_code'      => $errorCode,
            'lease_until'     => null,
            'next_attempt_at' => $nextAttemptAt,
            'updated_at'      => now(),
        ]);

        if ($released === 1) {
            self::dispatch($this->documentId)->delay($nextAttemptAt);
        }
    }

    private function markFailed(int $generation, string $errorCode): void
    {
        $this->claimed($generation)->update([
            'status'      => 'failed',
            'error_code'  => $errorCode,
            'lease_until' => null,
            'updated_at'  => now(),
        ]);
    }

    /** The row, only while this job still holds its lease. */
    private function claimed(int $generation): Builder
    {
        return DB::table('document_ingestions')
            ->where('document_id', $this->documentId)
            ->where('generation', $generation)
            ->where('status', 'processing')
            ->where('lease_until', '>', now());
    }
}
