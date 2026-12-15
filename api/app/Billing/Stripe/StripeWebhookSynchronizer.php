<?php

declare(strict_types=1);

namespace App\Billing\Stripe;

use RuntimeException;
use Stripe\StripeClient;
use Stripe\WebhookEndpoint;

final class StripeWebhookSynchronizer
{
    private const string DESCRIPTION = 'Sendocs billing webhooks';

    private const string METADATA_KEY = 'sendocs';

    private const string METADATA_VALUE = 'billing';

    /** @var list<string> */
    private const array EVENTS = [
        'customer.subscription.created',
        'customer.subscription.updated',
        'customer.subscription.deleted',
        'customer.updated',
        'customer.deleted',
        'invoice.payment_succeeded',
        'invoice.payment_action_required',
    ];

    /**
     * @return array{status: 'skipped'|'ready'|'created', url: string, endpoint_id: ?string, secret: ?string}
     */
    public function synchronize(StripeClient $stripe, string $url): array
    {
        $url = rtrim($url, '/');

        if ($this->isLocalUrl($url)) {
            return ['status' => 'skipped', 'url' => $url, 'endpoint_id' => null, 'secret' => null];
        }

        if (! filter_var($url, FILTER_VALIDATE_URL) || ! str_starts_with($url, 'https://')) {
            throw new RuntimeException('The webhook URL must be a valid public HTTPS URL.');
        }

        $matches = [];

        foreach ($stripe->webhookEndpoints->all(['limit' => 100])->autoPagingIterator() as $endpoint) {
            if ($endpoint->url === $url) {
                $matches[] = $endpoint;
            }
        }

        if (count($matches) > 1) {
            throw new RuntimeException("More than one Stripe webhook endpoint is configured for {$url}.");
        }

        if (isset($matches[0])) {
            $endpoint = $matches[0];
            $updates  = $this->updatesFor($endpoint);

            if ($updates !== []) {
                $endpoint = $stripe->webhookEndpoints->update($endpoint->id, $updates);
            }

            return ['status' => 'ready', 'url' => $url, 'endpoint_id' => $endpoint->id, 'secret' => null];
        }

        $endpoint = $stripe->webhookEndpoints->create([
            'url'            => $url,
            'enabled_events' => self::EVENTS,
            'description'    => self::DESCRIPTION,
            'metadata'       => [self::METADATA_KEY => self::METADATA_VALUE],
        ], ['idempotency_key' => 'sendocs-webhook-'.sha1($url)]);

        return [
            'status'      => 'created',
            'url'         => $url,
            'endpoint_id' => $endpoint->id,
            'secret'      => is_string($endpoint->secret) ? $endpoint->secret : null,
        ];
    }

    /**
     * Reconcile an existing endpoint without replacing metadata owned by the
     * operator. Stripe replaces metadata wholesale, so the tag is merged.
     *
     * @return array<string, mixed>
     */
    private function updatesFor(WebhookEndpoint $endpoint): array
    {
        $updates = [];

        $events = array_values($endpoint->enabled_events);
        sort($events);
        $expectedEvents = self::EVENTS;
        sort($expectedEvents);

        if ($events !== $expectedEvents) {
            $updates['enabled_events'] = self::EVENTS;
        }

        $metadata = $endpoint->metadata->toArray();

        if (($metadata[self::METADATA_KEY] ?? null) !== self::METADATA_VALUE) {
            $updates['metadata'] = [...$metadata, self::METADATA_KEY => self::METADATA_VALUE];
        }

        return $updates;
    }

    private function isLocalUrl(string $url): bool
    {
        $host = parse_url($url, PHP_URL_HOST);

        if (! is_string($host)) {
            return false;
        }

        $host = strtolower(trim($host, '[]'));

        return $host === 'localhost'
            || str_ends_with($host, '.localhost')
            || $host === '127.0.0.1'
            || $host === '::1';
    }
}
