<?php

declare(strict_types=1);

namespace App\Assistant\Jobs;

use App\Assistant\Services\AiDocumentDownloadUrl;
use App\Assistant\Services\AiServiceClient;
use App\Models\Document;
use App\Models\DocumentRequest;
use App\Models\RequestItem;
use App\Models\User;
use Illuminate\Bus\Queueable;
use Illuminate\Contracts\Queue\ShouldQueue;
use Illuminate\Foundation\Bus\Dispatchable;
use Illuminate\Queue\InteractsWithQueue;
use Illuminate\Queue\SerializesModels;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\DB;
use RuntimeException;
use Throwable;

final class IngestDocumentJob implements ShouldQueue
{
    use Dispatchable;
    use InteractsWithQueue;
    use Queueable;
    use SerializesModels;

    public int $tries = 3;

    public int $timeout = 75;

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

            if ($ingestion === null || $ingestion->attempts >= $this->tries) {
                return null;
            }

            $expiredProcessing = $ingestion->status === 'processing'
                && ($ingestion->lease_until === null || Carbon::parse($ingestion->lease_until)->isPast());

            if (in_array($ingestion->status, ['pending', 'stale'], true) === false && $expiredProcessing === false) {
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

            if ($ingestion->status === 'stale' || $expiredProcessing) {
                $generation += 1;
            }

            DB::table('document_ingestions')
                ->where('document_id', $this->documentId)
                ->where('generation', $ingestion->generation)
                ->update([
                    'status'      => 'processing',
                    'attempts'    => $attempt,
                    'generation'  => $generation,
                    // The lease exceeds the 75-second job timeout and expires
                    // before the database queue's 90-second retry_after.
                    'lease_until' => now()->addSeconds(85),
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
                ->update([
                    'status'          => $status,
                    'error_code'      => is_string($result['errorCode'] ?? null) ? $result['errorCode'] : null,
                    'embedding_model' => is_string($result['model'] ?? null) ? $result['model'] : null,
                    'lease_until'     => null,
                    'updated_at'      => now(),
                ]);
        } catch (Throwable $exception) {
            DB::table('document_ingestions')
                ->where('document_id', $this->documentId)
                ->where('generation', $claim['generation'])
                ->update([
                    'status'      => $claim['attempt'] >= $this->tries ? 'failed' : 'pending',
                    'error_code'  => 'ingestion_failed',
                    'lease_until' => null,
                    'updated_at'  => now(),
                ]);

            throw $exception;
        }
    }

    public function failed(Throwable $exception): void
    {
        DB::table('document_ingestions')
            ->where('document_id', $this->documentId)
            ->where('attempts', '>=', $this->tries)
            ->whereIn('status', ['pending', 'processing'])
            ->update([
                'status'      => 'failed',
                'error_code'  => 'ingestion_failed',
                'lease_until' => null,
                'updated_at'  => now(),
            ]);
    }
}
