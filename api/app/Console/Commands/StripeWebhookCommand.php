<?php

declare(strict_types=1);

namespace App\Console\Commands;

use App\Billing\Stripe\StripeWebhookSynchronizer;
use App\Billing\Stripe\WebhookSecretStore;
use Illuminate\Console\Command;
use Laravel\Cashier\Cashier;
use Stripe\Exception\ExceptionInterface;
use Stripe\WebhookEndpoint;

/**
 * Replaces Cashier's cashier:webhook. Cashier's version points at its own
 * route, which Sendocs does not load, and leaves the signing secret in the
 * Stripe Dashboard. This one defaults to the Sendocs webhook route and events,
 * saves the new secret to .env, and offers to remove older endpoints for the
 * same URL, whose secrets no longer match.
 */
final class StripeWebhookCommand extends Command
{
    protected $signature = 'cashier:webhook
        {--disabled : Immediately disable the webhook after creation}
        {--url= : The URL endpoint for the webhook}
        {--api-version= : The Stripe API version the webhook should use}
        {--no-save : Print the signing secret instead of saving it to .env}';

    protected $description = 'Create the Stripe webhook and save its signing secret';

    public function handle(WebhookSecretStore $store): int
    {
        $url = $this->webhookUrl();

        if (! filter_var($url, FILTER_VALIDATE_URL) || ! str_starts_with($url, 'https://')) {
            $this->components->error('The webhook URL must be a public HTTPS URL. For local development use: stripe listen --forward-to localhost:8000/api/v1/billing/webhooks/stripe');

            return self::FAILURE;
        }

        $endpoints = Cashier::stripe()->webhookEndpoints;

        try {
            $older = array_values(array_filter(
                iterator_to_array($endpoints->all(['limit' => 100])->autoPagingIterator(), false),
                static fn (WebhookEndpoint $endpoint): bool => rtrim($endpoint->url, '/') === $url,
            ));

            $endpoint = $endpoints->create(array_filter([
                'enabled_events' => config('cashier.webhook.events') ?: StripeWebhookSynchronizer::EVENTS,
                'url'            => $url,
                'api_version'    => $this->option('api-version') ?? Cashier::STRIPE_VERSION,
            ]));

            if ($this->option('disabled')) {
                $endpoints->update($endpoint->id, ['disabled' => true]);
            }
        } catch (ExceptionInterface $exception) {
            report($exception);
            $this->components->error('Stripe rejected the request: '.$exception->getMessage());

            return self::FAILURE;
        }

        $this->components->info("Stripe webhook created: {$endpoint->id} for {$url}");

        if ($this->option('disabled')) {
            $this->components->info('The webhook was disabled as requested. Enable it in the Stripe Dashboard when needed.');
        }

        $this->storeSecret($store, is_string($endpoint->secret) ? $endpoint->secret : null);
        $this->removeOlder($older);

        return self::SUCCESS;
    }

    private function webhookUrl(): string
    {
        $url = $this->option('url');

        if (! is_string($url) || trim($url) === '') {
            $url = route('billing.webhooks.stripe');
        }

        return rtrim(trim($url), '/');
    }

    private function storeSecret(WebhookSecretStore $store, ?string $secret): void
    {
        if ($secret === null) {
            $this->components->warn('Stripe returned no signing secret. Copy it from the Stripe Dashboard into STRIPE_WEBHOOK_SECRET.');

            return;
        }

        $path = $this->option('no-save') ? null : $store->save($secret);

        if ($path === null) {
            $this->components->warn('Set this as STRIPE_WEBHOOK_SECRET; Stripe will not show it again:');
            $this->line('STRIPE_WEBHOOK_SECRET='.$secret);

            return;
        }

        $this->components->info("Saved STRIPE_WEBHOOK_SECRET to {$path}.");

        if ($this->laravel->configurationIsCached()) {
            $this->callSilently('config:cache');
            $this->components->info('Configuration cache rebuilt.');
        }

        $this->line('If the API runs under Octane, run php artisan octane:reload so workers pick up the new secret.');
    }

    /**
     * @param  list<WebhookEndpoint>  $older
     */
    private function removeOlder(array $older): void
    {
        if ($older === []) {
            return;
        }

        $ids = implode(', ', array_map(static fn (WebhookEndpoint $endpoint): string => $endpoint->id, $older));

        $this->components->warn("Older endpoints for this URL still use the old secret: {$ids}.");

        if (! $this->input->isInteractive() || ! $this->confirm('Delete them from Stripe?', true)) {
            $this->line('Delete them in the Stripe Dashboard, or their events will fail signature checks.');

            return;
        }

        foreach ($older as $endpoint) {
            Cashier::stripe()->webhookEndpoints->delete($endpoint->id);
        }

        $this->components->info('Older endpoints deleted.');
    }
}
