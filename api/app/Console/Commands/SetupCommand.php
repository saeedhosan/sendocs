<?php

declare(strict_types=1);

namespace App\Console\Commands;

use App\Billing\Stripe\StripePlanSynchronizer;
use App\Billing\Stripe\StripeWebhookSynchronizer;
use App\Billing\Stripe\WebhookSecretStore;
use Illuminate\Console\Command;
use RuntimeException;
use Stripe\Exception\ExceptionInterface;
use Stripe\StripeClient;
use Throwable;

final class SetupCommand extends Command
{
    protected $signature = 'app:setup
        {--check : Check billing setup without making changes}
        {--force : Skip the confirmation for live-mode changes}
        {--webhook-url= : Public HTTPS URL for Stripe billing webhooks (default: this API under APP_URL)}';

    protected $description = 'Create or synchronize Sendocs Stripe billing setup';

    public function handle(StripePlanSynchronizer $synchronizer, StripeWebhookSynchronizer $webhooks, WebhookSecretStore $store): int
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

        $checkOnly  = (bool) $this->option('check');
        $webhookUrl = $this->webhookUrl();

        $this->components->info('Stripe mode: '.strtoupper($mode));

        if ($checkOnly === false && $mode === 'live' && $this->option('force') === false) {
            if ($this->confirm('This will create or update products, prices, and the webhook endpoint in your LIVE Stripe account. Continue?') === false) {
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

        try {
            $webhook = $webhooks->synchronize(new StripeClient($secret), $webhookUrl);
        } catch (RuntimeException $exception) {
            $this->error('Webhook setup failed: '.$exception->getMessage());

            return self::FAILURE;
        } catch (ExceptionInterface $exception) {
            report($exception);
            $this->error('Webhook setup failed. Check the API key permissions and application logs.');

            return self::FAILURE;
        } catch (Throwable $exception) {
            report($exception);
            $this->error('Webhook setup failed. Check the application logs.');

            return self::FAILURE;
        }

        if ($webhook['status'] === 'skipped') {
            $this->warn("Stripe cannot reach {$webhook['url']}; no webhook endpoint was created.");
            $this->line('For local development, run: stripe listen --forward-to localhost:8000/api/v1/billing/webhooks/stripe');
            $this->line('Copy the secret that Stripe CLI prints into STRIPE_WEBHOOK_SECRET.');
        } else {
            $this->line("Stripe webhook endpoint: {$webhook['url']}");
            $this->line("Stripe webhook endpoint ID: {$webhook['endpoint_id']}");

            if ($webhook['secret'] !== null && ($path = $store->save($webhook['secret'])) !== null) {
                $this->info("Saved the new signing secret as STRIPE_WEBHOOK_SECRET in {$path}.");

                // A cached configuration would keep checking events with the old secret.
                if ($this->laravel->configurationIsCached()) {
                    $this->callSilently('config:cache');
                    $this->info('Configuration cache rebuilt.');
                }
            } elseif ($webhook['secret'] !== null) {
                $this->warn('New signing secret. Copy it now; Stripe will not show it again. Set it as STRIPE_WEBHOOK_SECRET:');
                $this->line('STRIPE_WEBHOOK_SECRET='.$webhook['secret']);
            } else {
                $this->line('Existing webhook endpoint reused; Stripe does not reveal its signing secret again.');
                $this->line('If STRIPE_WEBHOOK_SECRET is missing or wrong, run: php artisan cashier:webhook');
            }
        }

        return self::SUCCESS;
    }

    private function webhookUrl(): string
    {
        $url = $this->option('webhook-url');

        return is_string($url) && trim($url) !== '' ? trim($url) : route('billing.webhooks.stripe');
    }
}
