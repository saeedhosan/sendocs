<?php

declare(strict_types=1);

use App\Billing\Stripe\StripePlanSynchronizer;
use Illuminate\Console\Command;
use Illuminate\Foundation\Inspiring;
use Illuminate\Support\Facades\Artisan;
use Illuminate\Support\Facades\Schedule;
use Stripe\Exception\ExceptionInterface;
use Stripe\StripeClient;

Schedule::command('storage:cleanup')->everyMinute()->withoutOverlapping();

Artisan::command('inspire', function (): void {
    $this->comment(Inspiring::quote());
})->purpose('Display an inspiring quote');

Artisan::command('app:setup {--check : Check billing setup without making changes} {--force : Skip the confirmation for live-mode changes}', function (StripePlanSynchronizer $synchronizer): int {
    $secret = config('cashier.secret');

    if (is_string($secret) === false || $secret === '') {
        $this->error('STRIPE_SECRET is required before billing can be set up.');

        return Command::FAILURE;
    }

    $mode = match (true) {
        str_starts_with($secret, 'sk_test_') => 'test',
        str_starts_with($secret, 'sk_live_') => 'live',
        default                              => null,
    };

    if ($mode === null) {
        $this->error('STRIPE_SECRET must be a standard Stripe secret key beginning with sk_test_ or sk_live_.');

        return Command::FAILURE;
    }

    $checkOnly = (bool) $this->option('check');

    $this->components->info('Stripe mode: '.strtoupper($mode));

    if ($checkOnly === false && $mode === 'live' && $this->option('force') === false) {
        if ($this->confirm('This will create or update products and prices in your LIVE Stripe account. Continue?') === false) {
            $this->comment('No changes made.');

            return Command::SUCCESS;
        }
    }

    try {
        $results = $synchronizer->synchronize(new StripeClient($secret), $checkOnly === false);
    } catch (RuntimeException $exception) {
        $this->error($exception->getMessage());

        return Command::FAILURE;
    } catch (ExceptionInterface $exception) {
        report($exception);
        $this->error('Stripe setup failed. Check the API key permissions and application logs.');

        return Command::FAILURE;
    } catch (Throwable $exception) {
        report($exception);
        $this->error('Stripe setup failed. Check the application logs.');

        return Command::FAILURE;
    }

    $allReady = true;

    foreach ($results as $result) {
        $configuredPrice = config('services.stripe.prices.'.$result['plan']);
        $priceConfigured = is_string($configuredPrice)
                                  && $configuredPrice !== ''
                                  && $configuredPrice === $result['price_id'];
        $ready    = $result['ready'] && $priceConfigured;
        $allReady = $allReady     && $ready;

        $this->line(sprintf(
            '%s: product %s; price %s; %s',
            ucfirst($result['plan']),
            $result['product_id'] ?? 'missing',
            $result['price_id']   ?? 'missing',
            $ready ? 'ready' : 'price ID needs configuration',
        ));
    }

    if ($checkOnly) {
        if ($allReady === false) {
            $this->warn('Billing is not ready. Run php artisan app:setup, then configure the reported STRIPE_PRICE_* values.');

            return Command::FAILURE;
        }

        $this->components->info('Stripe products, prices, and application configuration are ready.');

        return Command::SUCCESS;
    }

    $this->newLine();
    $this->info('Stripe catalog synchronization completed.');
    $this->line('Configure these values in the API environment:');

    foreach ($results as $result) {
        if ($result['price_id'] !== null) {
            $this->line('STRIPE_PRICE_'.strtoupper($result['plan']).'='.$result['price_id']);
        }
    }

    if ($allReady === false) {
        $this->warn('Billing will remain unavailable until the matching price IDs are configured in the API environment.');
    }

    return Command::SUCCESS;
})->purpose('Create or synchronize Sendocs Stripe products and monthly prices');
