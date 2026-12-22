<?php

declare(strict_types=1);

namespace App\Assistant\Services;

use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;
use RuntimeException;
use Throwable;

final class AiDeletionOutbox
{
    /**
     * Record the deletion in the caller's transaction.
     *
     * @param  'document'|'request'|'owner'  $scope
     */
    public function enqueue(string $scope, string $targetId): void
    {
        DB::table('ai_deletion_outbox')->insert([
            'id'              => (string) Str::uuid(),
            'scope'           => $scope,
            'target_id'       => $targetId,
            'attempts'        => 0,
            'next_attempt_at' => now(),
        ]);
    }

    /**
     * Deliver a bounded batch. Failed rows remain durable and retry next minute.
     */
    public function processBatch(): int
    {
        $entries = DB::table('ai_deletion_outbox')
            ->where('next_attempt_at', '<=', now())
            ->orderBy('next_attempt_at')
            ->orderBy('id')
            ->limit(100)
            ->get();

        $processed = 0;

        foreach ($entries as $entry) {
            try {
                $client = app(AiServiceClient::class);

                switch ($entry->scope) {
                    case 'document':
                        $client->deleteDocument((string) $entry->target_id);
                        break;

                    case 'request':
                        $client->deleteRequest((string) $entry->target_id);
                        break;

                    case 'owner':
                        $client->deleteOwner((string) $entry->target_id);
                        break;

                    default:
                        throw new RuntimeException('Unknown AI deletion scope.');
                }

                DB::table('ai_deletion_outbox')
                    ->where('id', $entry->id)
                    ->delete();

                $processed++;
            } catch (Throwable $exception) {
                DB::table('ai_deletion_outbox')
                    ->where('id', $entry->id)
                    ->update([
                        'attempts'        => min(32767, (int) $entry->attempts + 1),
                        'next_attempt_at' => now()->addMinute(),
                    ]);

                report($exception);
            }
        }

        return $processed;
    }
}
