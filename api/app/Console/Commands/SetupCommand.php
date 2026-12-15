<?php

declare(strict_types=1);

namespace App\Console\Commands;

use App\Billing\Stripe\StripePlanSynchronizer;
use Illuminate\Console\Command;
use RuntimeException;
use Stripe\Exception\ExceptionInterface;
use Stripe\StripeClient;
use Throwable;

final class SetupCommand extends Command
{
    protected $signature = 'app:setup
        {--check : Check billing setup without making changes}
        {--force : Skip the confirmation for live-mode changes}';

    protected $description = 'Create or synchronize Sendocs Stripe products and monthly prices';

    public function handle(StripePlanSynchronizer $synchronizer): int
    {
        $secret = config('cashier.secret');

        if (is_string($secret) === false || $secret === '') {
            $this->error('STRIPE_SECRET is required before billing can be set up.');

            return self::FAILURE;
        }

        $mode = match (true) {
            str_starts_with($secret, 'sk_test_') => 'test',
            str_starts_with($secret, 'sk_live_') => 'live',
            default                              => null,
        };

        if ($mode === null) {
            $this->error('STRIPE_SECRET must be a standard Stripe secret key beginning with sk_test_ or sk_live_.');

            return self::FAILURE;
        }

        $checkOnly = (bool) $this->option('check');

        $this->components->info('Stripe mode: '.strtoupper($mode));

        if ($checkOnly === false && $mode === 'live' && $this->option('force') === false) {
            if ($this->confirm('This will create or update products and prices in your LIVE Stripe account. Continue?') === false) {
                $this->comment('No changes made.');

                return self::SUCCESS;
            }
        }

        try {
            $results = $synchronizer->synchronize(new StripeClient($secret), $checkOnly === false);
        } catch (RuntimeException $exception) {
            $this->error($exception->getMessage());

            return self::FAILURE;
        } catch (ExceptionInterface $exception) {
            report($exception);
            $this->error('Stripe setup failed. Check the API key permissions and application logs.');

            return self::FAILURE;
        } catch (Throwable $exception) {
            report($exception);
            $this->error('Stripe setup failed. Check the application logs.');

            return self::FAILURE;
        }

        $allReady = true;

        foreach ($results as $result) {
            $ready    = $result['ready'];
            $allReady = $allReady && $ready;

            $this->line(sprintf(
                '%s: product %s; price %s; %s',
                ucfirst($result['plan']),
                $result['product_id'] ?? 'missing',
                $result['price_id']   ?? 'missing',
                $ready ? 'ready' : 'price needs configuration',
            ));
        }

        if ($checkOnly) {
            if ($allReady === false) {
                $this->warn('Billing is not ready. Run php artisan app:setup and ensure active monthly prices exist in Stripe.');

                return self::FAILURE;
            }

            $this->components->info('Stripe products, prices, and application configuration are ready.');

            return self::SUCCESS;
        }

        $this->newLine();
        $this->info('Stripe catalog synchronization completed.');
        $this->line('Stripe prices are discovered automatically from sendocs_plan metadata.');

        foreach ($results as $result) {
            if ($result['price_id'] !== null) {
                $this->line(ucfirst($result['plan']).': '.$result['price_id']);
            }
        }

        if ($allReady === false) {
            $this->warn('Billing will remain unavailable until active monthly prices exist in Stripe.');
        }

        return self::SUCCESS;
    }
}
