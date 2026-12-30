<?php

declare(strict_types=1);

namespace App\Console\Commands;

use App\Assistant\Jobs\IngestDocumentJob;
use Illuminate\Console\Command;
use Illuminate\Database\Query\Builder;
use Illuminate\Support\Facades\DB;

final class ProcessStaleAiIngestions extends Command
{
    /** Rows recovered per run. */
    private const int BATCH = 100;

    /** Minutes a due job may wait in the queue before it counts as lost. */
    private const int LOST_AFTER = 10;

    protected $signature = 'ai:ingestions:retry {--failed : Also give failed ingestions new attempts}';

    protected $description = 'Retry AI ingestions whose job died or was lost';

    public function handle(): int
    {
        $documentIds = [...$this->requeueExpired(), ...$this->requeueLost()];

        if ($this->option('failed')) {
            $documentIds = [...$documentIds, ...$this->requeueFailed()];
        }

        foreach ($documentIds as $documentId) {
            IngestDocumentJob::dispatch($documentId);
        }

        $this->info('Requeued '.count($documentIds).' AI ingestion(s).');

        return self::SUCCESS;
    }

    /**
     * Rows whose job died while it ran, or failed after the last attempt.
     *
     * @return list<string>
     */
    private function requeueExpired(): array
    {
        $expired = static fn (): Builder => DB::table('document_ingestions')
            ->where('status', 'processing')
            ->where('lease_until', '<=', now());

        $expired()->where('attempts', '>=', IngestDocumentJob::MAX_ATTEMPTS)->update([
            'status'      => 'failed',
            'error_code'  => 'lease_expired',
            'lease_until' => null,
            'updated_at'  => now(),
        ]);

        return $this->requeue($expired()->orderBy('lease_until'), [
            'error_code' => 'lease_expired',
            // An older worker that is still running can no longer finish the row.
            'generation' => DB::raw('generation + 1'),
        ]);
    }

    /**
     * Waiting rows whose job never came, such as after the queue was down
     * or cleared. A job that was only slow finds the row claimed and stops.
     *
     * @return list<string>
     */
    private function requeueLost(): array
    {
        return $this->requeue(
            DB::table('document_ingestions')
                ->where('status', 'pending')
                ->where('updated_at', '<=', now()->subMinutes(self::LOST_AFTER))
                ->orderBy('updated_at'),
            [],
        );
    }

    /**
     * Failed rows, at an operator's request.
     *
     * @return list<string>
     */
    private function requeueFailed(): array
    {
        return $this->requeue(
            DB::table('document_ingestions')->where('status', 'failed')->orderBy('updated_at'),
            ['attempts' => 0, 'error_code' => null, 'generation' => DB::raw('generation + 1')],
        );
    }

    /**
     * Make a batch of rows due now and return their documents.
     *
     * @param  array<string, mixed>  $changes
     * @return list<string>
     */
    private function requeue(Builder $rows, array $changes): array
    {
        return DB::transaction(function () use ($rows, $changes): array {
            /** @var list<string> $documentIds */
            $documentIds = $rows->limit(self::BATCH)->lockForUpdate()->pluck('document_id')->all();

            DB::table('document_ingestions')->whereIn('document_id', $documentIds)->update([
                'status'          => 'pending',
                'lease_until'     => null,
                'next_attempt_at' => null,
                'updated_at'      => now(),
                ...$changes,
            ]);

            return $documentIds;
        });
    }
}
