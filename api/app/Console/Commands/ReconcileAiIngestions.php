<?php

declare(strict_types=1);

namespace App\Console\Commands;

use App\Assistant\Services\AiServiceClient;
use App\Exceptions\ApiException;
use Illuminate\Console\Command;
use Illuminate\Support\Collection;
use Illuminate\Support\Facades\DB;

/**
 * Find documents the API calls ready but the AI service no longer holds,
 * such as after its database was restored. They become `stale`, so the
 * next question prepares them again; nothing is re-read before that.
 */
final class ReconcileAiIngestions extends Command
{
    /** The most documents the AI service checks per call. */
    private const int BATCH = 500;

    protected $signature = 'ai:ingestions:reconcile';

    protected $description = 'Mark ready documents the AI service does not hold as stale';

    public function handle(AiServiceClient $client): int
    {
        $stale = 0;

        try {
            DB::table('document_ingestions')
                ->where('status', 'ready')
                ->select('document_id')
                ->chunkById(self::BATCH, function (Collection $rows) use ($client, &$stale): void {
                    /** @var list<string> $documentIds */
                    $documentIds = $rows->pluck('document_id')->all();

                    $stale += DB::table('document_ingestions')
                        ->whereIn('document_id', $client->missingDocuments($documentIds))
                        ->where('status', 'ready')
                        ->update([
                            'status'        => 'stale',
                            'error_code'    => 'chunks_missing',
                            'index_version' => null,
                            'updated_at'    => now(),
                        ]);
                }, 'document_id');
        } catch (ApiException $apiException) {
            $this->error('The AI service is unavailable: '.$apiException->getMessage());

            return self::FAILURE;
        }

        $this->info("Marked {$stale} AI ingestion(s) stale.");

        return self::SUCCESS;
    }
}
