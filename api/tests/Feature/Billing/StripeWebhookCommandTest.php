<?php

declare(strict_types=1);

use App\Console\Commands\StripeWebhookCommand;
use Illuminate\Console\Command;
use Illuminate\Support\Facades\Artisan;
use Illuminate\Support\Facades\File;
use Illuminate\Support\Facades\URL;

const STRIPE_WEBHOOK_COMMAND_URL = 'https://api.example.com/api/v1/billing/webhooks/stripe';

/**
 * @return array<string, mixed>
 */
function webhookEndpoint(string $id, string $url = STRIPE_WEBHOOK_COMMAND_URL, ?string $secret = null): array
{
    return [
        'id'             => $id,
        'object'         => 'webhook_endpoint',
        'url'            => $url,
        'enabled_events' => [],
        'metadata'       => [],
        'status'         => 'enabled',
        ...($secret === null ? [] : ['secret' => $secret]),
    ];
}

/**
 * @param  list<array<string, mixed>>  $endpoints
 */
function stubWebhookEndpoints(array $endpoints = []): void
{
    fakeStripe()
        ->on('GET /v1/webhook_endpoints', ['object' => 'list', 'data' => $endpoints, 'has_more' => false, 'url' => '/v1/webhook_endpoints'])
        ->on('POST /v1/webhook_endpoints', webhookEndpoint('we_new', secret: 'whsec_fresh'));
}

beforeEach(function (): void {
    config(['cashier.secret' => 'sk_test_sendocs', 'cashier.webhook.secret' => null]);

    $this->envDir = sys_get_temp_dir().'/sendocs-env-'.bin2hex(random_bytes(6));
    mkdir($this->envDir);
    app()->useEnvironmentPath($this->envDir);
});

afterEach(function (): void {
    File::deleteDirectory($this->envDir);
});

test('the Sendocs command replaces the Cashier cashier:webhook command', function (): void {
    expect(Artisan::all()['cashier:webhook'])->toBeInstanceOf(StripeWebhookCommand::class);
});

test('creates the webhook and replaces the secret in .env', function (): void {
    file_put_contents($this->envDir.'/.env', "APP_NAME=Sendocs\nSTRIPE_WEBHOOK_SECRET=whsec_old\nAPP_DEBUG=false\n");
    stubWebhookEndpoints();

    test()->artisan('cashier:webhook --url='.STRIPE_WEBHOOK_COMMAND_URL)
        ->expectsOutputToContain('Saved STRIPE_WEBHOOK_SECRET')
        ->doesntExpectOutputToContain('whsec_fresh')
        ->assertExitCode(Command::SUCCESS);

    expect(file_get_contents($this->envDir.'/.env'))->toBe("APP_NAME=Sendocs\nSTRIPE_WEBHOOK_SECRET=whsec_fresh\nAPP_DEBUG=false\n")
        ->and(config('cashier.webhook.secret'))->toBe('whsec_fresh')
        ->and(fakeStripe()->sent('POST /v1/webhook_endpoints')[0]['url'])->toBe(STRIPE_WEBHOOK_COMMAND_URL);
});

test('appends the secret when .env has no entry for it', function (): void {
    file_put_contents($this->envDir.'/.env', 'APP_NAME=Sendocs');
    stubWebhookEndpoints();

    test()->artisan('cashier:webhook --url='.STRIPE_WEBHOOK_COMMAND_URL)->assertExitCode(Command::SUCCESS);

    expect(file_get_contents($this->envDir.'/.env'))->toBe("APP_NAME=Sendocs\nSTRIPE_WEBHOOK_SECRET=whsec_fresh\n");
});

test('prints the secret when there is no .env file', function (): void {
    stubWebhookEndpoints();

    test()->artisan('cashier:webhook --url='.STRIPE_WEBHOOK_COMMAND_URL)
        ->expectsOutputToContain('STRIPE_WEBHOOK_SECRET=whsec_fresh')
        ->assertExitCode(Command::SUCCESS);

    expect(file_exists($this->envDir.'/.env'))->toBeFalse();
});

test('prints instead of saving with --no-save', function (): void {
    file_put_contents($this->envDir.'/.env', "STRIPE_WEBHOOK_SECRET=whsec_old\n");
    stubWebhookEndpoints();

    test()->artisan('cashier:webhook --no-save --url='.STRIPE_WEBHOOK_COMMAND_URL)
        ->expectsOutputToContain('STRIPE_WEBHOOK_SECRET=whsec_fresh')
        ->assertExitCode(Command::SUCCESS);

    expect(file_get_contents($this->envDir.'/.env'))->toBe("STRIPE_WEBHOOK_SECRET=whsec_old\n");
});

test('defaults to the Sendocs webhook route', function (): void {
    URL::forceRootUrl('https://api.example.com');
    URL::forceScheme('https');
    stubWebhookEndpoints();

    test()->artisan('cashier:webhook --no-save')->assertExitCode(Command::SUCCESS);

    expect(fakeStripe()->sent('POST /v1/webhook_endpoints')[0]['url'])->toBe(STRIPE_WEBHOOK_COMMAND_URL);
});

test('offers to delete older endpoints for the same URL', function (): void {
    stubWebhookEndpoints([webhookEndpoint('we_old'), webhookEndpoint('we_other', 'https://other.example.com/hook')]);
    fakeStripe()->on('DELETE /v1/webhook_endpoints/we_old', ['id' => 'we_old', 'object' => 'webhook_endpoint', 'deleted' => true]);

    test()->artisan('cashier:webhook --no-save --url='.STRIPE_WEBHOOK_COMMAND_URL)
        ->expectsConfirmation('Delete them from Stripe?', 'yes')
        ->assertExitCode(Command::SUCCESS);

    expect(fakeStripe()->sent('DELETE /v1/webhook_endpoints/we_old'))->toHaveCount(1)
        ->and(fakeStripe()->sent('DELETE /v1/webhook_endpoints/we_other'))->toBe([]);
});

test('rejects a URL that is not public HTTPS', function (): void {
    test()->artisan('cashier:webhook --url=http://localhost:8000/api/v1/billing/webhooks/stripe')
        ->assertExitCode(Command::FAILURE);

    expect(fakeStripe()->wasCalled())->toBeFalse();
});
