<?php

declare(strict_types=1);

use App\Billing\Contracts\BillingProvider;
use App\Billing\Data\CheckoutSession;
use App\Billing\Plan;
use App\Billing\Stripe\StripeBillingProvider;
use App\Models\User;
use Stripe\ApiRequestor;
use Stripe\HttpClient\ClientInterface;
use Stripe\StripeClient;

/**
 * Records Stripe API calls and answers each with the next canned body.
 */
final class RecordingStripeHttpClient implements ClientInterface
{
    /** @var list<array{method: string, url: string, params: array<string, mixed>}> */
    public array $requests = [];

    /** @param  list<array<string, mixed>>  $responses */
    public function __construct(private array $responses) {}

    public function request($method, $absUrl, $headers, $params, $hasFile, $apiMode = 'v1', $maxNetworkRetries = null): array
    {
        $this->requests[] = ['method' => $method, 'url' => $absUrl, 'params' => $params];

        return [json_encode(array_shift($this->responses), JSON_THROW_ON_ERROR), 200, []];
    }
}

function stripeProvider(RecordingStripeHttpClient $http, array $prices = ['pro' => 'price_pro', 'max' => 'price_max']): StripeBillingProvider
{
    ApiRequestor::setHttpClient($http);

    return new StripeBillingProvider(new StripeClient('sk_test_123'), 'sk_test_123', $prices);
}

afterEach(function (): void {
    ApiRequestor::setHttpClient(null);
});

test('is the bound billing provider', function (): void {
    expect(app(BillingProvider::class))->toBeInstanceOf(StripeBillingProvider::class)
        ->and(app(BillingProvider::class)->name())->toBe('stripe');
});

test('supports only paid plans with a secret and a configured price', function (): void {
    $http = new RecordingStripeHttpClient([]);

    expect(stripeProvider($http)->supports(Plan::Pro))->toBeTrue()
        ->and(stripeProvider($http)->supports(Plan::Free))->toBeFalse()
        ->and(stripeProvider($http, ['pro' => 'price_pro', 'max' => ''])->supports(Plan::Max))->toBeFalse()
        ->and((new StripeBillingProvider(new StripeClient(), null, ['pro' => 'price_pro']))->supports(Plan::Pro))->toBeFalse();
});

test('creates a customer tagged with the owner id', function (): void {
    $owner = User::factory()->create(['name' => 'Ada', 'email' => 'ada@example.com']);
    $http  = new RecordingStripeHttpClient([['id' => 'cus_123', 'object' => 'customer']]);

    expect(stripeProvider($http)->createCustomer($owner))->toBe('cus_123')
        ->and($http->requests[0]['method'])->toBe('post')
        ->and($http->requests[0]['url'])->toEndWith('/v1/customers')
        ->and($http->requests[0]['params'])->toMatchArray([
            'email'    => 'ada@example.com',
            'name'     => 'Ada',
            'metadata' => ['user_id' => $owner->getKey()],
        ]);
});

test('starts a subscription checkout for the plan price', function (): void {
    $owner = User::factory()->create();
    $http  = new RecordingStripeHttpClient([[
        'id'     => 'cs_test_1',
        'object' => 'checkout.session',
        'url'    => 'https://checkout.stripe.com/c/pay/cs_test_1',
    ]]);

    $session = stripeProvider($http)->createCheckoutSession(
        $owner,
        'cus_123',
        Plan::Max,
        'https://app.test/account/billing?checkout=success',
        'https://app.test/account/billing?checkout=cancelled',
    );

    $metadata = ['user_id' => $owner->getKey(), 'plan' => 'max'];

    expect($session->id)->toBe('cs_test_1')
        ->and($session->url)->toBe('https://checkout.stripe.com/c/pay/cs_test_1')
        ->and($http->requests[0]['url'])->toEndWith('/v1/checkout/sessions')
        ->and($http->requests[0]['params'])->toMatchArray([
            'mode'                => 'subscription',
            'customer'            => 'cus_123',
            'client_reference_id' => $owner->getKey(),
            'line_items'          => [['price' => 'price_max', 'quantity' => 1]],
            'success_url'         => 'https://app.test/account/billing?checkout=success',
            'cancel_url'          => 'https://app.test/account/billing?checkout=cancelled',
            'metadata'            => $metadata,
            'subscription_data'   => ['metadata' => $metadata],
        ]);
});

test('refuses to start checkout without a configured price', function (): void {
    $owner = User::factory()->create();
    $http  = new RecordingStripeHttpClient([]);

    expect(fn (): CheckoutSession => stripeProvider($http, [])->createCheckoutSession($owner, 'cus_123', Plan::Pro, 'https://a.test', 'https://b.test'))
        ->toThrow(InvalidArgumentException::class);

    expect($http->requests)->toBe([]);
});
