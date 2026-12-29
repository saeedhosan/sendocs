<?php

declare(strict_types=1);

namespace App\Console\Commands;

use App\Assistant\Services\AiIndexMigration;
use App\Assistant\Services\AiServiceClient;
use App\Exceptions\ApiException;
use Illuminate\Console\Command;

final class ShowAiIndexStatus extends Command
{
    protected $signature = 'ai:index:status';

    protected $description = 'Show the active and target AI index versions and the migration progress';

    public function handle(AiServiceClient $client, AiIndexMigration $migration): int
    {
        try {
            $index = $client->index();
        } catch (ApiException $apiException) {
            $this->error('The AI service is unavailable: '.$apiException->getMessage());

            return self::FAILURE;
        }

        $progress = $migration->progress($index['target']['id']);

        $this->table(['', 'Value'], [
            ['Active version', $index['active']['id']],
            ['Target version', $index['target']['id']],
            ['Migrating', $index['migrating'] ? 'yes' : 'no'],
            ['Documents in the active version', $index['documents']['active']],
            ['Missing from the target', $index['documents']['missing']],
            ['Ready documents', $progress['ready']],
            ['Re-embedded', $progress['done']],
            ['Waiting', $progress['pending'] + $progress['queued']],
            ['Running', $progress['processing']],
            ['Failed', $progress['failed']],
        ]);

        if ($progress['failed'] > 0) {
            $this->warn('Run `php artisan ai:index:migrate --retry-failed` to try the failed documents again.');
        }

        return self::SUCCESS;
    }
}
