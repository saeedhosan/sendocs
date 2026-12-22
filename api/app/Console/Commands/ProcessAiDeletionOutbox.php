<?php

declare(strict_types=1);

namespace App\Console\Commands;

use App\Assistant\Services\AiDeletionOutbox;
use Illuminate\Console\Command;

final class ProcessAiDeletionOutbox extends Command
{
    protected $signature = 'ai:deletions:process';

    protected $description = 'Deliver pending AI service deletions';

    public function handle(AiDeletionOutbox $outbox): int
    {
        $processed = $outbox->processBatch();

        $this->info("Delivered {$processed} AI deletion(s).");

        return self::SUCCESS;
    }
}
