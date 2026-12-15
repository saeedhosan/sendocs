<?php

declare(strict_types=1);

use Illuminate\Console\Command;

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

beforeEach(function (): void {
    config([
        'cashier.secret' => 'sk_test_sendocs',
    ]);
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
