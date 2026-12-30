<?php

declare(strict_types=1);

namespace App\Console\Commands;

use App\Assistant\Services\AiServiceClient;
use App\Exceptions\ApiException;
use Illuminate\Console\Command;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;

final class ShowAiIngestions extends Command
{
    protected $signature = 'ai:ingestions:status {document? : A document id, to show each stage of its ingest}';

    protected $description = 'Show AI ingestions by status and error, or one document in detail';

    public function handle(AiServiceClient $client): int
    {
        $documentId = $this->argument('document');

        return is_string($documentId) ? $this->showDocument($client, $documentId) : $this->showTotals();
    }

    private function showTotals(): int
    {
        $rows = DB::table('document_ingestions')
            ->selectRaw('status, error_code, count(*) as total, min(updated_at) as oldest')
            ->groupBy('status', 'error_code')
            ->orderBy('status')
            ->orderBy('error_code')
            ->get();

        $this->table(
            ['Status', 'Error', 'Documents', 'Oldest change'],
            $rows->map(static fn (object $row): array => [$row->status, $row->error_code ?? '-', $row->total, $row->oldest])->all(),
        );

        if ($rows->contains('status', 'failed')) {
            $this->warn('Run `php artisan ai:ingestions:retry --failed` to try the failed documents again.');
        }

        return self::SUCCESS;
    }

    private function showDocument(AiServiceClient $client, string $documentId): int
    {
        $row = Str::isUuid($documentId)
            ? DB::table('document_ingestions')->where('document_id', $documentId)->first()
            : null;

        if ($row === null) {
            $this->error('Ask AI is not enabled for this document.');

            return self::FAILURE;
        }

        $this->table(['', 'Value'], [
            ['Status', $row->status],
            ['Error', $row->error_code ?? '-'],
            ['Attempts', $row->attempts],
            ['Generation', $row->generation],
            ['Lease until', $row->lease_until ?? '-'],
            ['Next attempt', $row->next_attempt_at ?? '-'],
            ['Last change', $row->updated_at],
        ]);

        try {
            $ingestions = $client->ingestions($documentId);
        } catch (ApiException $apiException) {
            $this->error('The AI service is unavailable: '.$apiException->getMessage());

            return self::FAILURE;
        }

        $this->table(
            ['Index version', 'Stage', 'Status', 'Runs', 'Read ms', 'Embed ms', 'Error'],
            array_map(static fn (array $ingestion): array => [
                $ingestion['indexVersion'],
                $ingestion['stage'],
                $ingestion['status'],
                $ingestion['attempts'],
                $ingestion['readMs']    ?? '-',
                $ingestion['embedMs']   ?? '-',
                $ingestion['errorCode'] ?? '-',
            ], $ingestions),
        );

        return self::SUCCESS;
    }
}
