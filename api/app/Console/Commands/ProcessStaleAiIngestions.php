<?php

declare(strict_types=1);

namespace App\Console\Commands;

use App\Assistant\Jobs\IngestDocumentJob;
use Illuminate\Console\Command;
use Illuminate\Support\Facades\DB;

final class ProcessStaleAiIngestions extends Command
{
    protected $signature = 'ai:ingestions:retry';

    protected $description = 'Retry AI ingestions whose processing leases have expired';

    public function handle(): int
    {
        /** @var list<string> $documentIds */
        $documentIds = DB::transaction(function (): array {
            $rows = DB::table('document_ingestions')
                ->where('status', 'processing')
                ->whereNotNull('lease_until')
                ->where('lease_until', '<=', now())
                ->orderBy('lease_until')
                ->limit(100)
                ->lockForUpdate()
                ->get(['document_id', 'attempts', 'generation']);

            $documentIds = [];

            foreach ($rows as $row) {
                if ($row->attempts >= IngestDocumentJob::MAX_ATTEMPTS) {
                    DB::table('document_ingestions')
                        ->where('document_id', $row->document_id)
                        ->where('generation', $row->generation)
                        ->update([
                            'status'      => 'failed',
                            'error_code'  => 'ingestion_failed',
                            'lease_until' => null,
                            'updated_at'  => now(),
                        ]);

                    continue;
                }

                $documentId = (string) $row->document_id;

                DB::table('document_ingestions')
                    ->where('document_id', $documentId)
                    ->where('generation', $row->generation)
                    ->update([
                        'status'      => 'pending',
                        'error_code'  => null,
                        'generation'  => $row->generation + 1,
                        'lease_until' => null,
                        'updated_at'  => now(),
                    ]);

                $documentIds[] = $documentId;
            }

            return $documentIds;
        });

        foreach ($documentIds as $documentId) {
            IngestDocumentJob::dispatch($documentId);
        }

        $this->info('Requeued '.count($documentIds).' stale AI ingestion(s).');

        return self::SUCCESS;
    }
}
