<?php

declare(strict_types=1);

namespace App\Assistant\Jobs;

use App\Assistant\Services\AiDocumentDownloadUrl;
use App\Assistant\Services\AiServiceClient;
use App\Exceptions\ApiException;
use App\Models\Document;
use App\Models\DocumentRequest;
use App\Models\RequestItem;
use App\Models\User;
use Illuminate\Bus\Queueable;
use Illuminate\Contracts\Queue\ShouldQueue;
use Illuminate\Foundation\Bus\Dispatchable;
use Illuminate\Queue\InteractsWithQueue;
use Illuminate\Queue\SerializesModels;
use Illuminate\Support\Facades\DB;
use RuntimeException;
use Throwable;

final class IngestDocumentJob implements ShouldQueue
{
    use Dispatchable;
    use InteractsWithQueue;
    use Queueable;
    use SerializesModels;

    public const int MAX_ATTEMPTS = 3;

    public int $tries = self::MAX_ATTEMPTS;

    /** Above the client's ingest timeout, below the queue's retry_after. */
    public int $timeout = 260;

    /** @var list<int> */
    public array $backoff = [30, 120];

    public function __construct(public readonly string $documentId)
    {
        $this->onQueue('ai');
    }

    public function handle(AiServiceClient $client, AiDocumentDownloadUrl $downloadUrls): void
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
                    'status'      => 'processing',
                    'attempts'    => $attempt,
                    'generation'  => $generation,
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

        $hasActiveLease = DB::table('document_ingestions')
            ->where('document_id', $this->documentId)
            ->where('generation', $claim['generation'])
            ->where('status', 'processing')
            ->where('lease_until', '>', now())
            ->exists();

        if ($hasActiveLease === false) {
            return;
        }

        /** @var Document $document */
        $document = $claim['document'];
        /** @var User $owner */
        $owner = $claim['owner'];

        try {
            $result = $client->ingest([
                'documentId'  => $this->documentId,
                'requestId'   => $claim['requestId'],
                'ownerId'     => (string) $owner->getKey(),
                'generation'  => $claim['generation'],
                'mimeType'    => $document->mime_type,
                'downloadUrl' => $downloadUrls->for($document),
                'maxBytes'    => $owner->effectivePlan()->maxFileSizeBytes(),
            ]);

            $status = $result['status'] ?? null;

            if ($status === 'superseded') {
                return;
            }

            if (in_array($status, ['ready', 'unsupported'], true) === false) {
                throw new RuntimeException('AI service returned an invalid ingestion status.');
            }

            DB::table('document_ingestions')
                ->where('document_id', $this->documentId)
                ->where('generation', $claim['generation'])
                ->where('lease_until', '>', now())
                ->update([
                    'status'          => $status,
                    'error_code'      => is_string($result['errorCode'] ?? null) ? $result['errorCode'] : null,
                    'embedding_model' => is_string($result['model'] ?? null) ? $result['model'] : null,
                    'lease_until'     => null,
                    'updated_at'      => now(),
                ]);
        } catch (Throwable $throwable) {
            // The budget resets at midnight, so trying again in minutes is pointless.
            $overBudget = $throwable instanceof ApiException && $throwable->errorCode === AiServiceClient::BUDGET_EXCEEDED;

            DB::table('document_ingestions')
                ->where('document_id', $this->documentId)
                ->where('generation', $claim['generation'])
                ->where('lease_until', '>', now())
                ->update([
                    'status'      => $overBudget || $claim['attempt'] >= self::MAX_ATTEMPTS ? 'failed' : 'pending',
                    'error_code'  => $overBudget ? AiServiceClient::BUDGET_EXCEEDED : 'ingestion_failed',
                    'lease_until' => null,
                    'updated_at'  => now(),
                ]);

            if ($overBudget) {
                return;
            }

            throw $throwable;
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
}
