<?php

declare(strict_types=1);

namespace App\Assistant\Actions;

use App\Assistant\Services\AiServiceClient;
use App\Console\Commands\ProcessStaleAiIngestions;
use App\Exceptions\ApiException;
use App\Models\Document;
use App\Models\DocumentIngestion;
use App\Models\User;
use Illuminate\Support\Facades\DB;

/**
 * Read the text Ask AI extracted from a file. A file that is not prepared yet
 * is queued, as the first question about it does.
 */
final readonly class ReadDocumentText
{
    public function __construct(
        private AiServiceClient $client,
        private EnableDocumentAssistant $enable,
    ) {}

    /**
     * The caller has checked that the owner allows this.
     *
     * @return array{pages: list<array{page: int|null, text: string}>, nextPosition: int|null}
     */
    public function handle(User $owner, Document $document, int $position): array
    {
        $item = $document->requestItem()->firstOrFail();

        if ($this->status($document) === 'ready') {
            try {
                return $this->client->documentText([
                    'documentId' => (string) $document->getKey(),
                    'requestId'  => (string) $item->request_id,
                    'ownerId'    => (string) $owner->getKey(),
                    'checksum'   => $document->sha256,
                    'position'   => $position,
                ]);
            } catch (ApiException $apiException) {
                if ($apiException->errorCode !== 'text_not_found') {
                    throw $apiException;
                }

                // Lost, or stored before checksums were kept: read the file again.
                DB::table('document_ingestions')
                    ->where('document_id', $document->getKey())
                    ->where('status', 'ready')
                    ->update(['status' => 'stale', 'error_code' => 'chunks_missing', 'updated_at' => now()]);
            }
        }

        if ($this->status($document) === 'unsupported') {
            throw new ApiException('document_unsupported', 'Sendocs cannot read this file. It has no text, or it is damaged or too long.', 422);
        }

        // Read before a failed file starts again, so the failure is not hidden.
        $ingestion = $document->ingestion()->first(['status', 'updated_at']);

        $this->enable->handle($owner, (string) $item->request_id, (string) $item->getKey());

        throw new ApiException('document_not_ready', match (true) {
            $ingestion?->status === 'failed' => 'Sendocs could not read this file the last time it tried, so it is trying again. Try again in 5 minutes.',
            $this->isLate($ingestion)        => 'Reading this file is taking longer than it should, so something may be wrong on our side. Try again in an hour, and tell the Sendocs team if it still does not work.',
            default                          => 'Sendocs is still reading this file. Try again in a minute.',
        }, 409);
    }

    /**
     * Whether the file has waited so long that its job, the queue, or the AI
     * service must be down.
     */
    private function isLate(?DocumentIngestion $ingestion): bool
    {
        return in_array($ingestion?->status, ['pending', 'processing'], true)
            && $ingestion->updated_at->lte(now()->subMinutes(ProcessStaleAiIngestions::LOST_AFTER));
    }

    private function status(Document $document): ?string
    {
        return $document->ingestion()->value('status');
    }
}
