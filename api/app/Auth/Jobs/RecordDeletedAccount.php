<?php

declare(strict_types=1);

namespace App\Auth\Jobs;

use App\Models\DeletedAccount;
use Carbon\CarbonInterface;
use Illuminate\Bus\Queueable;
use Illuminate\Contracts\Queue\ShouldBeEncrypted;
use Illuminate\Contracts\Queue\ShouldQueue;
use Illuminate\Foundation\Bus\Dispatchable;
use Illuminate\Queue\InteractsWithQueue;

/**
 * Save the history record of a deleted account. The job carries plain values
 * because the user row is gone when it runs, and is encrypted because they
 * identify a person. A retry keeps one record.
 */
final class RecordDeletedAccount implements ShouldBeEncrypted, ShouldQueue
{
    use Dispatchable;
    use InteractsWithQueue;
    use Queueable;

    /** Seconds between attempts. */
    public int $backoff = 60;

    public function __construct(
        public readonly string $userId,
        public readonly string $name,
        public readonly string $email,
        public readonly int $freeRequestsUsed,
        public readonly CarbonInterface $deletedAt,
    ) {}

    public function handle(): void
    {
        DeletedAccount::query()->firstOrCreate(['id' => $this->userId], [
            'name'               => $this->name,
            'email'              => $this->email,
            'free_requests_used' => $this->freeRequestsUsed,
            'deleted_at'         => $this->deletedAt,
        ]);
    }
}
