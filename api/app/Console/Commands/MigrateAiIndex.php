<?php

declare(strict_types=1);

namespace App\Console\Commands;

use App\Assistant\Services\AiIndexMigration;
use App\Exceptions\ApiException;
use Illuminate\Console\Command;

final class MigrateAiIndex extends Command
{
    protected $signature = 'ai:index:migrate {--retry-failed : Try documents that failed every attempt again}';

    protected $description = 'Re-embed ready documents into the configured AI index version and switch to it once complete';

    public function handle(AiIndexMigration $migration): int
    {
        try {
            $result = $migration->run((bool) $this->option('retry-failed'));
        } catch (ApiException $apiException) {
            $this->error('AI index migration skipped: '.$apiException->getMessage());

            return self::FAILURE;
        }

        if ($result['switched']) {
            $this->info('Switched the AI index to '.$result['target'].'.');
        } elseif ($result['active'] !== $result['target']) {
            $progress = $migration->progress($result['target']);

            $this->info(sprintf(
                'Migrating the AI index to %s: %d done, %d to do, %d failed; queued %d.',
                $result['target'],
                $progress['done'],
                $progress['pending'] + $progress['queued'] + $progress['processing'],
                $progress['failed'],
                $result['dispatched'],
            ));
        } else {
            $this->info('The AI index is up to date; queued '.$result['dispatched'].' check(s).');
        }

        return self::SUCCESS;
    }
}
