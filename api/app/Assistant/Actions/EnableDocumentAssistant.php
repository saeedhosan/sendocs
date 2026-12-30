<?php

declare(strict_types=1);

namespace App\Assistant\Actions;

use App\Assistant\Jobs\IngestDocumentJob;
use App\Exceptions\ApiException;
use App\Models\User;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\RateLimiter;

final class EnableDocumentAssistant
{
    /** Each retry can pay for reading a scan again, so retries are limited per document. */
    private const int RETRY_COOLDOWN = 60;

    private const int RETRIES_PER_DAY = 3;

    /**
     * Explicitly opt one uploaded document into Ask AI.
     *
     * The ingestion row is also the opt-in record: documents without one are
     * never sent to the AI service.
     *
     * @return array{documentId: string, qaStatus: string}
     */
    public function handle(User $owner, string $requestId, string $itemId): array
    {
        /** @var array{documentId: string, qaStatus: string, dispatch: bool} $result */
        $result = DB::transaction(function () use ($owner, $requestId, $itemId): array {
            $document = DB::table('documents')
                ->join('request_items', 'request_items.id', '=', 'documents.request_item_id')
                ->join('document_requests', 'document_requests.id', '=', 'request_items.request_id')
                ->where('document_requests.owner_id', $owner->getKey())
                ->where('document_requests.id', $requestId)
                ->where('request_items.id', $itemId)
                ->lockForUpdate()
                ->first(['documents.id']);

            if ($document === null) {
                throw new ApiException('not_found', 'Not found.', 404);
            }

            $documentId = (string) $document->id;
            $ingestion  = DB::table('document_ingestions')
                ->where('document_id', $documentId)
                ->lockForUpdate()
                ->first();

            $shouldDispatch = false;

            if ($ingestion === null) {
                DB::table('document_ingestions')->insert([
                    'document_id' => $documentId,
                    'status'      => 'pending',
                    'attempts'    => 0,
                    'generation'  => 1,
                    'updated_at'  => now(),
                ]);

                $status         = 'pending';
                $shouldDispatch = true;
            } elseif (in_array($ingestion->status, ['failed', 'unsupported', 'stale'], true)) {
                // Stale chunks are the service's doing, not a retry by the owner.
                if ($ingestion->status !== 'stale') {
                    $this->limitRetries($documentId);
                }

                DB::table('document_ingestions')
                    ->where('document_id', $documentId)
                    ->update([
                        'status'          => 'pending',
                        'error_code'      => null,
                        'attempts'        => 0,
                        'generation'      => $ingestion->generation + 1,
                        'lease_until'     => null,
                        'next_attempt_at' => null,
                        'updated_at'      => now(),
                    ]);

                $status         = 'pending';
                $shouldDispatch = true;
            } else {
                $status = (string) $ingestion->status;
            }

            return [
                'documentId' => $documentId,
                'qaStatus'   => $status,
                'dispatch'   => $shouldDispatch,
            ];
        });

        if ($result['dispatch']) {
            IngestDocumentJob::dispatch($result['documentId']);
        }

        return [
            'documentId' => $result['documentId'],
            'qaStatus'   => $result['qaStatus'],
        ];
    }

    /** Runs under the ingestion row's lock, so parallel retries count one by one. */
    private function limitRetries(string $documentId): void
    {
        $cooldown = 'assistant.retry-cooldown:'.$documentId;
        $daily    = 'assistant.retries:'.$documentId;

        if (RateLimiter::tooManyAttempts($daily, self::RETRIES_PER_DAY)) {
            $seconds = RateLimiter::availableIn($daily);
            $hours   = max(1, (int) ceil($seconds / 3600));

            throw $this->retryLimited(
                'AI has tried this file too many times today. Try again in '.$hours.($hours === 1 ? ' hour.' : ' hours.'),
                $seconds,
            );
        }

        if (RateLimiter::tooManyAttempts($cooldown, 1)) {
            throw $this->retryLimited(
                'AI tried this file a moment ago. Wait a minute, then try again.',
                RateLimiter::availableIn($cooldown),
            );
        }

        RateLimiter::hit($cooldown, self::RETRY_COOLDOWN);
        RateLimiter::hit($daily, 86_400);
    }

    private function retryLimited(string $message, int $seconds): ApiException
    {
        return new ApiException('ai_retry_limited', $message, 429, headers: ['Retry-After' => (string) $seconds]);
    }
}
