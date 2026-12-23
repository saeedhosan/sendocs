<?php

declare(strict_types=1);

namespace App\Assistant\Actions;

use App\Assistant\Jobs\IngestDocumentJob;
use App\Exceptions\ApiException;
use App\Models\User;
use Illuminate\Support\Facades\DB;

final class EnableDocumentAssistant
{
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
                DB::table('document_ingestions')
                    ->where('document_id', $documentId)
                    ->update([
                        'status'      => 'pending',
                        'error_code'  => null,
                        'attempts'    => 0,
                        'generation'  => $ingestion->generation + 1,
                        'lease_until' => null,
                        'updated_at'  => now(),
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
}
