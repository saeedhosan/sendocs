<?php

declare(strict_types=1);

namespace App\Console\Commands;

use App\Assistant\Services\AiIndexMigration;
use App\Assistant\Services\AiServiceClient;
use App\Exceptions\ApiException;
use Illuminate\Console\Command;

final class PruneAiIndex extends Command
{
    protected $signature = 'ai:index:prune {version : The retired index version to delete} {--force : Skip the confirmation}';

    protected $description = 'Delete a retired AI index version and its chunks; switching back to it then re-embeds every document';

    public function handle(AiServiceClient $client, AiIndexMigration $migration): int
    {
        $version = (string) $this->argument('version');

        if (! $this->option('force') && ! $this->confirm("Delete every chunk of {$version}?")) {
            return self::FAILURE;
        }

        try {
            $client->pruneIndex($version);
        } catch (ApiException $apiException) {
            $this->error('Not pruned: '.$apiException->getMessage());

            return self::FAILURE;
        }

        $migration->forget($version);

        $this->info("Pruned {$version}.");

        return self::SUCCESS;
    }
}
