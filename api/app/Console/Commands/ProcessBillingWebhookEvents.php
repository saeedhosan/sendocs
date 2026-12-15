<?php

declare(strict_types=1);

namespace App\Console\Commands;

use App\Billing\Webhooks\WebhookProcessor;
use Illuminate\Console\Command;

final class ProcessBillingWebhookEvents extends Command
{
    protected $signature = 'billing:webhooks';

    protected $description = 'Retry due billing webhook events and recover interrupted ones';

    public function handle(WebhookProcessor $processor): int
    {
        $processed = $processor->processDue();

        $this->info("Processed {$processed} billing webhook event(s).");

        return self::SUCCESS;
    }
}
