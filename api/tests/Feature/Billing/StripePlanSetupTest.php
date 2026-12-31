<?php

declare(strict_types=1);

use Illuminate\Console\Command;
use Illuminate\Support\Facades\File;
use Illuminate\Support\Facades\URL;

function stripeProductFixture(string $id, string $plan): array
{
    return [
        'id'          => $id,
        'object'      => 'product',
        'active'      => true,
        'name'        => 'Sendocs '.ucfirst($plan),
        'description' => 'Sendocs '.ucfirst($plan).' monthly subscription.',
        'metadata'    => ['sendocs_plan' => $plan],
    ];
}

function stripePriceFixture(string $id, string $product, int $amount, string $plan): array
{
    return [
        'id'          => $id,
        'object'      => 'price',
        'active'      => true,
        'product'     => $product,
        'currency'    => 'usd',
        'unit_amount' => $amount,
        'recurring'   => ['interval' => 'month', 'interval_count' => 1],
        'metadata'    => ['sendocs_plan' => $plan],
    ];
}

function stripeListFixture(array $data): array
{
    return ['object' => 'list', 'data' => $data, 'has_more' => false, 'url' => '/v1/products'];
}

/**
 * @param  list<string>  $events
 * @param  array<string, string>  $metadata
 * @return array<string, mixed>
 */
function stripeWebhookEndpointFixture(string $id, string $url, array $events = [], array $metadata = [], ?string $secret = null): array
{
    return [
        'id'             => $id,
        'object'         => 'webhook_endpoint',
        'url'            => $url,
        'enabled_events' => $events,
        'description'    => 'Sendocs billing webhooks',
        'metadata'       => $metadata,
        'status'         => 'enabled',
        ...($secret === null ? [] : ['secret' => $secret]),
    ];
}

function stubWebhookSetupCatalog(): void
{
    fakeStripe()
        ->on('GET /v1/products', stripeListFixture([]))
        ->on('POST /v1/products', stripeProductFixture('prod_pro', 'pro'))
        ->on('POST /v1/products', stripeProductFixture('prod_max', 'max'))
        ->on('GET /v1/prices', stripeListFixture([]))
        ->on('POST /v1/prices', stripePriceFixture('price_pro', 'prod_pro', 1000, 'pro'))
        ->on('POST /v1/prices', stripePriceFixture('price_max', 'prod_max', 2000, 'max'));
}

/**
 * @return list<array<string, mixed>>
 */
function webhookSetupRequests(): array
{
    return array_values(array_filter(
        fakeStripe()->requests,
        static fn (array $request): bool => str_contains($request['path'], 'webhook_endpoints'),
    ));
}

beforeEach(function (): void {
    config([
        'cashier.secret' => 'sk_test_sendocs',
    ]);

    // Never touch the real .env: point the app at an empty temporary folder.
    $this->envDir = sys_get_temp_dir().'/sendocs-env-'.bin2hex(random_bytes(6));
    mkdir($this->envDir);
    app()->useEnvironmentPath($this->envDir);
});

afterEach(function (): void {
    File::deleteDirectory($this->envDir);
});

test('creates the Sendocs paid products and monthly prices in Stripe', function (): void {
    fakeStripe()
        ->on('GET /v1/products', stripeListFixture([]))
        ->on('POST /v1/products', stripeProductFixture('prod_pro', 'pro'))
        ->on('POST /v1/products', stripeProductFixture('prod_max', 'max'))
        ->on('GET /v1/prices', stripeListFixture([]))
        ->on('POST /v1/prices', stripePriceFixture('price_pro', 'prod_pro', 1000, 'pro'))
        ->on('POST /v1/prices', stripePriceFixture('price_max', 'prod_max', 2000, 'max'));

    test()->artisan('app:setup')
        ->assertExitCode(Command::SUCCESS);

    expect(fakeStripe()->sent('POST /v1/products'))->toHaveCount(2)
        ->and(fakeStripe()->sent('POST /v1/prices'))->toHaveCount(2);
});

test('check mode is read only and validates the Stripe catalog', function (): void {
    fakeStripe()
        ->on('GET /v1/products', stripeListFixture([
            stripeProductFixture('prod_pro', 'pro'),
            stripeProductFixture('prod_max', 'max'),
        ]))
        ->on('GET /v1/prices', stripeListFixture([
            stripePriceFixture('price_pro', 'prod_pro', 1000, 'pro'),
        ]))
        ->on('GET /v1/prices', stripeListFixture([
            stripePriceFixture('price_max', 'prod_max', 2000, 'max'),
        ]));

    test()->artisan('app:setup --check')->assertExitCode(Command::SUCCESS);

    expect(fakeStripe()->sent('POST /v1/products'))->toBe([])
        ->and(fakeStripe()->sent('POST /v1/prices'))->toBe([]);
});

test('refuses to run when the Stripe key mode cannot be identified', function (): void {
    config(['cashier.secret' => 'invalid_key']);

    test()->artisan('app:setup')->assertExitCode(Command::FAILURE);

    expect(fakeStripe()->wasCalled())->toBeFalse();
});

test('check mode accepts the Stripe catalog without local price configuration', function (): void {
    fakeStripe()
        ->on('GET /v1/products', stripeListFixture([
            stripeProductFixture('prod_pro', 'pro'),
            stripeProductFixture('prod_max', 'max'),
        ]))
        ->on('GET /v1/prices', stripeListFixture([
            stripePriceFixture('price_pro', 'prod_pro', 1000, 'pro'),
        ]))
        ->on('GET /v1/prices', stripeListFixture([
            stripePriceFixture('price_max', 'prod_max', 2000, 'max'),
        ]));

    test()->artisan('app:setup --check')->assertExitCode(Command::SUCCESS);

    expect(fakeStripe()->sent('POST /v1/products'))->toBe([])
        ->and(fakeStripe()->sent('POST /v1/prices'))->toBe([]);
});

test('creates the webhook for this API under APP_URL when no URL is provided', function (): void {
    URL::forceRootUrl('https://api.example.com');
    URL::forceScheme('https');
    $url = 'https://api.example.com/api/v1/billing/webhooks/stripe';
    file_put_contents($this->envDir.'/.env', "STRIPE_WEBHOOK_SECRET=whsec_old\n");

    stubWebhookSetupCatalog();
    fakeStripe()
        ->on('GET /v1/webhook_endpoints', stripeListFixture([]))
        ->on('POST /v1/webhook_endpoints', stripeWebhookEndpointFixture('we_1', $url, secret: 'whsec_new'));

    test()->artisan('app:setup')->assertExitCode(Command::SUCCESS);

    expect(fakeStripe()->sent('POST /v1/webhook_endpoints')[0]['url'])->toBe($url)
        ->and(file_get_contents($this->envDir.'/.env'))->toBe("STRIPE_WEBHOOK_SECRET=whsec_new\n");
});

test('creates the Stripe webhook endpoint and prints its signing secret when a URL is provided', function (): void {
    $url = 'https://example.com/api/v1/billing/webhooks/stripe';

    stubWebhookSetupCatalog();
    fakeStripe()
        ->on('GET /v1/webhook_endpoints', stripeListFixture([]))
        ->on('POST /v1/webhook_endpoints', stripeWebhookEndpointFixture('we_1', $url, secret: 'whsec_new'));

    test()->artisan('app:setup --webhook-url='.$url)
        ->assertExitCode(Command::SUCCESS)
        ->expectsOutputToContain('STRIPE_WEBHOOK_SECRET=whsec_new');

    $created = fakeStripe()->sent('POST /v1/webhook_endpoints')[0];

    expect($created)->toMatchArray([
        'url'         => $url,
        'description' => 'Sendocs billing webhooks',
        'metadata'    => ['sendocs' => 'billing'],
    ])->and($created['enabled_events'])->toBe([
        'customer.subscription.created',
        'customer.subscription.updated',
        'customer.subscription.deleted',
        'customer.updated',
        'customer.deleted',
        'invoice.payment_succeeded',
        'invoice.payment_action_required',
    ]);
});

test('saves a new webhook signing secret to the .env file when one exists', function (): void {
    $url = 'https://example.com/api/v1/billing/webhooks/stripe';
    file_put_contents($this->envDir.'/.env', "APP_NAME=Sendocs\nSTRIPE_WEBHOOK_SECRET=\n");

    stubWebhookSetupCatalog();
    fakeStripe()
        ->on('GET /v1/webhook_endpoints', stripeListFixture([]))
        ->on('POST /v1/webhook_endpoints', stripeWebhookEndpointFixture('we_1', $url, secret: 'whsec_new'));

    test()->artisan('app:setup --webhook-url='.$url)
        ->assertExitCode(Command::SUCCESS)
        ->expectsOutputToContain('Saved the new signing secret')
        ->doesntExpectOutputToContain('whsec_new');

    expect(file_get_contents($this->envDir.'/.env'))->toBe("APP_NAME=Sendocs\nSTRIPE_WEBHOOK_SECRET=whsec_new\n")
        ->and(config('cashier.webhook.secret'))->toBe('whsec_new');
});

test('reuses and reconciles an existing Stripe webhook endpoint without a secret', function (): void {
    $url      = 'https://example.com/api/v1/billing/webhooks/stripe';
    $existing = stripeWebhookEndpointFixture('we_existing', $url, ['customer.subscription.deleted'], ['owner' => 'ops']);

    stubWebhookSetupCatalog();
    fakeStripe()
        ->on('GET /v1/webhook_endpoints', stripeListFixture([$existing]))
        ->on('POST /v1/webhook_endpoints/we_existing', stripeWebhookEndpointFixture('we_existing', $url));

    test()->artisan('app:setup --webhook-url='.$url)
        ->assertExitCode(Command::SUCCESS)
        ->expectsOutputToContain('Existing webhook endpoint reused');

    expect(fakeStripe()->sent('POST /v1/webhook_endpoints'))->toBe([])
        ->and(fakeStripe()->sent('POST /v1/webhook_endpoints/we_existing')[0])->toMatchArray([
            'enabled_events' => [
                'customer.subscription.created',
                'customer.subscription.updated',
                'customer.subscription.deleted',
                'customer.updated',
                'customer.deleted',
                'invoice.payment_succeeded',
                'invoice.payment_action_required',
            ],
            'metadata' => ['owner' => 'ops', 'sendocs' => 'billing'],
        ]);
});

test('skips webhook setup for a local URL', function (): void {
    stubWebhookSetupCatalog();

    test()->artisan('app:setup --webhook-url=http://localhost:8000/api/v1/billing/webhooks/stripe')
        ->assertExitCode(Command::SUCCESS)
        ->expectsOutputToContain('stripe listen --forward-to');

    expect(webhookSetupRequests())->toBe([]);
});

test('rejects a webhook URL that is not public HTTPS', function (): void {
    stubWebhookSetupCatalog();

    test()->artisan('app:setup --webhook-url=http://example.com/api/v1/billing/webhooks/stripe')
        ->assertExitCode(Command::FAILURE);

    expect(webhookSetupRequests())->toBe([]);
});

test('check mode leaves Stripe webhook endpoints untouched', function (): void {
    fakeStripe()
        ->on('GET /v1/products', stripeListFixture([
            stripeProductFixture('prod_pro', 'pro'),
            stripeProductFixture('prod_max', 'max'),
        ]))
        ->on('GET /v1/prices', stripeListFixture([
            stripePriceFixture('price_pro', 'prod_pro', 1000, 'pro'),
        ]))
        ->on('GET /v1/prices', stripeListFixture([
            stripePriceFixture('price_max', 'prod_max', 2000, 'max'),
        ]));

    test()->artisan('app:setup --check --webhook-url=https://example.com/api/v1/billing/webhooks/stripe')
        ->assertExitCode(Command::SUCCESS);

    expect(webhookSetupRequests())->toBe([]);
});
