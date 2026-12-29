<?php

declare(strict_types=1);

namespace App\Assistant\Services;

use App\Assistant\Jobs\ReembedDocumentJob;
use App\Exceptions\ApiException;
use Illuminate\Database\Query\Builder;
use Illuminate\Support\Collection;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Log;

/**
 * Moves every ready document to the embedding index version the AI
 * service is configured for, then switches search to it.
 *
 * The AI service keeps serving the active version until the switch, so
 * answers keep working throughout. Each run is resumable: one row per
 * document and version in `document_reembeddings` records its progress,
 * a lease guards each job, and failures retry up to `MAX_ATTEMPTS` before
 * the row is left `failed` for an operator. The switch is the service's
 * own atomic check that the new version covers every document.
 */
final readonly class AiIndexMigration
{
    public const int MAX_ATTEMPTS = 3;

    /** The most documents being re-embedded at once. */
    public const int BATCH = 100;

    private const int LEASE_MINUTES = 15;

    public function __construct(private AiServiceClient $client) {}

    /**
     * One scheduled step: plan, retry, dispatch, and switch when complete.
     *
     * @return array{active: string, target: string, dispatched: int, switched: bool}
     */
    public function run(bool $retryFailed = false): array
    {
        $index  = $this->client->index();
        $active = $index['active']['id'];
        $target = $index['target']['id'];

        DB::table('document_reembeddings')
            ->where('index_version', '!=', $target)
            ->where('status', '!=', 'done')
            ->delete();

        if ($retryFailed) {
            DB::table('document_reembeddings')
                ->where('index_version', $target)
                ->where('status', 'failed')
                ->update(['status' => 'pending', 'attempts' => 0, 'error_code' => null, 'updated_at' => now()]);
        }

        $this->plan($target);
        $this->requeueExpired($target);
        $dispatched = $this->dispatch($target);
        $switched   = $active !== $target && $this->isComplete($target) && $this->activate($target);

        return [
            'active'     => $switched ? $target : $active,
            'target'     => $target,
            'dispatched' => $dispatched,
            'switched'   => $switched,
        ];
    }

    /**
     * Rows per status for one version, and how many ready documents exist.
     *
     * @return array{ready: int, pending: int, queued: int, processing: int, done: int, failed: int}
     */
    public function progress(string $indexVersion): array
    {
        $counts = DB::table('document_reembeddings')
            ->where('index_version', $indexVersion)
            ->selectRaw('status, count(*) as total')
            ->groupBy('status')
            ->pluck('total', 'status');

        $count = static fn (string $status): int => (int) ($counts[$status] ?? 0);

        return [
            'ready'      => DB::table('document_ingestions')->where('status', 'ready')->count(),
            'pending'    => $count('pending'),
            'queued'     => $count('queued'),
            'processing' => $count('processing'),
            'done'       => $count('done'),
            'failed'     => $count('failed'),
        ];
    }

    /**
     * Forget a pruned version, so switching back to it later re-embeds
     * every document instead of trusting copies that are gone.
     */
    public function forget(string $indexVersion): void
    {
        DB::table('document_reembeddings')->where('index_version', $indexVersion)->delete();

        DB::table('document_ingestions')
            ->where('index_version', $indexVersion)
            ->update(['index_version' => null]);
    }

    /**
     * Add a pending row for every ready document the target may lack: not
     * written there by its own ingest, and not yet re-embedded at its
     * current generation. A finished row for an older generation is
     * planned again.
     */
    private function plan(string $target): void
    {
        DB::table('document_reembeddings')
            ->where('index_version', $target)
            ->where('status', 'done')
            ->whereExists(static fn (Builder $query): Builder => $query
                ->from('document_ingestions')
                ->whereColumn('document_ingestions.document_id', 'document_reembeddings.document_id')
                ->whereColumn('document_ingestions.generation', '>', 'document_reembeddings.generation'))
            ->update(['status' => 'pending', 'attempts' => 0, 'error_code' => null, 'updated_at' => now()]);

        DB::table('document_ingestions')
            ->where('status', 'ready')
            ->where(static fn (Builder $query): Builder => $query
                ->whereNull('index_version')
                ->orWhere('index_version', '!=', $target))
            ->whereNotExists(static fn (Builder $query): Builder => $query
                ->from('document_reembeddings')
                ->whereColumn('document_reembeddings.document_id', 'document_ingestions.document_id')
                ->where('document_reembeddings.index_version', $target))
            ->orderBy('document_id')
            ->select('document_id')
            ->chunk(500, function (Collection $rows) use ($target): void {
                DB::table('document_reembeddings')->insertOrIgnore($rows->map(static fn (object $row): array => [
                    'document_id'   => $row->document_id,
                    'index_version' => $target,
                    'status'        => 'pending',
                    'attempts'      => 0,
                    'updated_at'    => now(),
                ])->all());
            });
    }

    /**
     * Hand back rows whose job died, or fail them after the last attempt.
     */
    private function requeueExpired(string $target): void
    {
        $expired = static fn (): Builder => DB::table('document_reembeddings')
            ->where('index_version', $target)
            ->whereIn('status', ['queued', 'processing'])
            ->where('lease_until', '<=', now());

        $expired()->where('attempts', '>=', self::MAX_ATTEMPTS)->update([
            'status'      => 'failed',
            'error_code'  => 'reembed_failed',
            'lease_until' => null,
            'updated_at'  => now(),
        ]);

        $expired()->update(['status' => 'pending', 'lease_until' => null, 'updated_at' => now()]);
    }

    /**
     * Queue pending rows, keeping at most `BATCH` in flight.
     */
    private function dispatch(string $target): int
    {
        $inFlight = DB::table('document_reembeddings')
            ->where('index_version', $target)
            ->whereIn('status', ['queued', 'processing'])
            ->count();

        $slots = self::BATCH - $inFlight;

        if ($slots <= 0) {
            return 0;
        }

        $documentIds = DB::table('document_reembeddings')
            ->where('index_version', $target)
            ->where('status', 'pending')
            ->orderBy('updated_at')
            ->orderBy('document_id')
            ->limit($slots)
            ->pluck('document_id');

        $dispatched = 0;

        foreach ($documentIds as $documentId) {
            $claimed = DB::table('document_reembeddings')
                ->where('document_id', $documentId)
                ->where('index_version', $target)
                ->where('status', 'pending')
                ->update([
                    'status'      => 'queued',
                    'lease_until' => now()->addMinutes(self::LEASE_MINUTES),
                    'updated_at'  => now(),
                ]);

            if ($claimed === 1) {
                ReembedDocumentJob::dispatch((string) $documentId, $target);
                $dispatched++;
            }
        }

        return $dispatched;
    }

    /**
     * True once no ingest is writing and every ready document is in the
     * target at its current generation. A write that slips in anyway is
     * caught by the service's own check, or refused once the old version
     * is retired and retried into the new one.
     */
    private function isComplete(string $target): bool
    {
        $ingesting = DB::table('document_ingestions')
            ->where('status', 'processing')
            ->where('lease_until', '>', now())
            ->exists();

        if ($ingesting) {
            return false;
        }

        return DB::table('document_ingestions')
            ->where('status', 'ready')
            ->where(static fn (Builder $query): Builder => $query
                ->whereNull('index_version')
                ->orWhere('index_version', '!=', $target))
            ->whereNotExists(static fn (Builder $query): Builder => $query
                ->from('document_reembeddings')
                ->whereColumn('document_reembeddings.document_id', 'document_ingestions.document_id')
                ->where('document_reembeddings.index_version', $target)
                ->where('document_reembeddings.status', 'done')
                ->whereColumn('document_reembeddings.generation', '>=', 'document_ingestions.generation'))
            ->doesntExist();
    }

    /**
     * Ask the AI service to switch. It checks its own copy of every
     * document first; when it still finds one missing, the documents
     * thought to be written there by their own ingest are planned again.
     */
    private function activate(string $target): bool
    {
        try {
            $this->client->activateIndex($target);
        } catch (ApiException $apiException) {
            if ($apiException->errorCode !== 'index_incomplete') {
                throw $apiException;
            }

            Log::warning('AI index switch refused: documents are missing.', [
                'index_version' => $target,
                'missing'       => $apiException->details['missing'] ?? null,
            ]);

            DB::table('document_ingestions')
                ->where('status', 'ready')
                ->where('index_version', $target)
                ->update(['index_version' => null]);

            return false;
        }

        Log::info('AI index switched.', ['index_version' => $target]);

        return true;
    }
}
