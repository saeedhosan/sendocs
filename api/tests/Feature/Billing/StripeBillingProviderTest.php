<?php

declare(strict_types=1);

use App\Billing\Contracts\BillingProvider;
use App\Billing\Data\CheckoutSession;
use App\Billing\Data\PaymentIssue;
use App\Billing\Data\ProviderSubscription;
use App\Billing\Plan;
use App\Billing\Stripe\StripeBillingProvider;
use App\Billing\Stripe\StripeErrorBoundary;
use App\Models\User;
use Stripe\ApiRequestor;
use Stripe\Exception\UnexpectedValueException;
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
    expect(app(BillingProvider::class))->toBeInstanceOf(StripeErrorBoundary::class)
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
    $http  = new RecordingStripeHttpClient([
        ['object' => 'list', 'data' => [], 'has_more' => false],
        [
            'id'     => 'cs_test_1',
            'object' => 'checkout.session',
            'url'    => 'https://checkout.stripe.com/c/pay/cs_test_1',
        ],
    ]);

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
        ->and($http->requests[1]['url'])->toEndWith('/v1/checkout/sessions')
        ->and($http->requests[1]['params'])->toMatchArray([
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

test('finds the subscription an event is about', function (array $object, ?string $expected): void {
    $http = new RecordingStripeHttpClient([['id' => 'evt_1', 'object' => 'event', 'type' => $object['__type'], 'data' => ['object' => array_diff_key($object, ['__type' => true])]]]);

    expect(stripeProvider($http)->subscriptionIdForEvent('evt_1'))->toBe($expected)
        ->and($http->requests[0]['method'])->toBe('get')
        ->and($http->requests[0]['url'])->toEndWith('/v1/events/evt_1');
})->with([
    'checkout'     => [['__type' => 'checkout.session.completed', 'object' => 'checkout.session', 'id' => 'cs_1', 'subscription' => 'sub_1'], 'sub_1'],
    'subscription' => [['__type' => 'customer.subscription.updated', 'object' => 'subscription', 'id' => 'sub_2'], 'sub_2'],
    'invoice'      => [['__type' => 'invoice.paid', 'object' => 'invoice', 'id' => 'in_1', 'parent' => ['subscription_details' => ['subscription' => 'sub_3']]], 'sub_3'],
    'one-off'      => [['__type' => 'invoice.paid', 'object' => 'invoice', 'id' => 'in_2', 'parent' => null], null],
    'unrelated'    => [['__type' => 'customer.created', 'object' => 'customer', 'id' => 'cus_1'], null],
]);

test('reads a subscription back with its plan and period', function (string $remoteStatus, string $status): void {
    $http = new RecordingStripeHttpClient([[
        'id'                   => 'sub_1',
        'object'               => 'subscription',
        'customer'             => 'cus_1',
        'status'               => $remoteStatus,
        'cancel_at_period_end' => true,
        'metadata'             => ['user_id' => 'user-1'],
        'items'                => ['object' => 'list', 'data' => [[
            'id'                   => 'si_1',
            'object'               => 'subscription_item',
            'price'                => ['id' => 'price_max', 'object' => 'price'],
            'current_period_start' => 1798761600,
            'current_period_end'   => 1801440000,
        ]]],
    ]]);

    $subscription = stripeProvider($http)->retrieveSubscription('sub_1');

    expect($subscription->id)->toBe('sub_1')
        ->and($subscription->customerId)->toBe('cus_1')
        ->and($subscription->status)->toBe($status)
        ->and($subscription->plan)->toBe(Plan::Max)
        ->and($subscription->currentPeriodStart?->getTimestamp())->toBe(1798761600)
        ->and($subscription->currentPeriodEnd?->getTimestamp())->toBe(1801440000)
        ->and($subscription->cancelAtPeriodEnd)->toBeTrue()
        ->and($subscription->userId)->toBe('user-1');
})->with([
    ['active', ProviderSubscription::STATUS_ACTIVE],
    ['trialing', ProviderSubscription::STATUS_ACTIVE],
    ['past_due', ProviderSubscription::STATUS_PAST_DUE],
    ['canceled', ProviderSubscription::STATUS_ENDED],
    ['unpaid', ProviderSubscription::STATUS_ENDED],
    ['incomplete', ProviderSubscription::STATUS_PENDING],
]);

test('counts failed payment attempts only while the subscription is past due', function (string $status, ?array $invoice, int $expected): void {
    $http = new RecordingStripeHttpClient([[
        'id'             => 'sub_1',
        'object'         => 'subscription',
        'customer'       => 'cus_1',
        'status'         => $status,
        'metadata'       => [],
        'latest_invoice' => $invoice === null ? null : ['id' => 'in_1', 'object' => 'invoice', ...$invoice],
        'items'          => ['object' => 'list', 'data' => []],
    ]]);

    expect(stripeProvider($http)->retrieveSubscription('sub_1')->failedPaymentAttempts)->toBe($expected)
        ->and($http->requests[0]['params'])->toBe(['expand' => ['latest_invoice']]);
})->with([
    'past due, open invoice' => ['past_due', ['status' => 'open', 'attempt_count' => 3], 3],
    'past due, paid invoice' => ['past_due', ['status' => 'paid', 'attempt_count' => 2], 0],
    'active'                 => ['active', ['status' => 'open', 'attempt_count' => 1], 0],
    'no invoice'             => ['past_due', null, 0],
]);

test('reads a dispute back to its current outcome', function (string $status, string $kind): void {
    $http = new RecordingStripeHttpClient([
        ['id' => 'evt_1', 'object' => 'event', 'type' => 'charge.dispute.created', 'data' => ['object' => ['id' => 'dp_1', 'object' => 'dispute']]],
        ['id' => 'dp_1', 'object' => 'dispute', 'status' => $status, 'charge' => ['id' => 'ch_1', 'object' => 'charge', 'customer' => 'cus_1']],
    ]);

    $issue = stripeProvider($http)->paymentIssueForEvent('evt_1');

    expect($issue?->customerId)->toBe('cus_1')
        ->and($issue?->kind)->toBe($kind)
        ->and($http->requests[1]['url'])->toEndWith('/v1/disputes/dp_1')
        ->and($http->requests[1]['params'])->toBe(['expand' => ['charge']]);
})->with([
    ['needs_response', PaymentIssue::DISPUTE_OPEN],
    ['under_review', PaymentIssue::DISPUTE_OPEN],
    ['won', PaymentIssue::DISPUTE_WON],
    ['warning_closed', PaymentIssue::DISPUTE_WON],
    ['lost', PaymentIssue::DISPUTE_LOST],
]);

test('treats only a full refund as ending the subscription', function (bool $refunded, ?string $kind): void {
    $http = new RecordingStripeHttpClient([
        ['id' => 'evt_1', 'object' => 'event', 'type' => 'charge.refunded', 'data' => ['object' => ['id' => 'ch_1', 'object' => 'charge']]],
        ['id' => 'ch_1', 'object' => 'charge', 'refunded' => $refunded, 'customer' => 'cus_1'],
    ]);

    expect(stripeProvider($http)->paymentIssueForEvent('evt_1')?->kind)->toBe($kind)
        ->and($http->requests[1]['url'])->toEndWith('/v1/charges/ch_1');
})->with([
    'full'    => [true, PaymentIssue::FULL_REFUND],
    'partial' => [false, null],
]);

test('ignores other charge events and charges without a customer', function (): void {
    $other = new RecordingStripeHttpClient([
        ['id' => 'evt_1', 'object' => 'event', 'type' => 'charge.succeeded', 'data' => ['object' => ['id' => 'ch_1', 'object' => 'charge']]],
    ]);
    $guest = new RecordingStripeHttpClient([
        ['id' => 'evt_2', 'object' => 'event', 'type' => 'charge.refunded', 'data' => ['object' => ['id' => 'ch_2', 'object' => 'charge']]],
        ['id' => 'ch_2', 'object' => 'charge', 'refunded' => true, 'customer' => null],
    ]);

    expect(stripeProvider($other)->paymentIssueForEvent('evt_1'))->toBeNull()
        ->and(count($other->requests))->toBe(1)
        ->and(stripeProvider($guest)->paymentIssueForEvent('evt_2'))->toBeNull();
});

test('cancels a subscription at once without proration', function (): void {
    $http = new RecordingStripeHttpClient([['id' => 'sub_1', 'object' => 'subscription', 'status' => 'canceled']]);

    stripeProvider($http)->cancelSubscriptionNow('sub_1');

    expect($http->requests[0]['method'])->toBe('delete')
        ->and($http->requests[0]['url'])->toEndWith('/v1/subscriptions/sub_1')
        ->and($http->requests[0]['params'])->toBe(['invoice_now' => 'false', 'prorate' => 'false']);
});

test('schedules cancellation and returns the updated subscription', function (): void {
    $http = new RecordingStripeHttpClient([[
        'id'                   => 'sub_1',
        'object'               => 'subscription',
        'customer'             => 'cus_1',
        'status'               => 'active',
        'cancel_at_period_end' => true,
        'metadata'             => [],
        'items'                => ['object' => 'list', 'data' => []],
    ]]);

    $subscription = stripeProvider($http)->setCancelAtPeriodEnd('sub_1', true);

    expect($subscription->cancelAtPeriodEnd)->toBeTrue()
        ->and($http->requests[0]['method'])->toBe('post')
        ->and($http->requests[0]['url'])->toEndWith('/v1/subscriptions/sub_1')
        ->and($http->requests[0]['params'])->toBe(['cancel_at_period_end' => 'true', 'expand' => ['latest_invoice']]);
});

/**
 * A Stripe subscription on the given price, optionally under a schedule.
 *
 * @return array<string, mixed>
 */
function stripeSubscriptionOn(string $price, ?string $schedule = null): array
{
    return [
        'id'       => 'sub_1',
        'object'   => 'subscription',
        'customer' => 'cus_1',
        'status'   => 'active',
        'metadata' => [],
        'schedule' => $schedule,
        'items'    => ['object' => 'list', 'data' => [[
            'id'                   => 'si_1',
            'object'               => 'subscription_item',
            'price'                => ['id' => $price, 'object' => 'price', 'recurring' => ['interval' => 'month', 'interval_count' => 1]],
            'current_period_start' => 1798761600,
            'current_period_end'   => 1801440000,
        ]]],
    ];
}

test('upgrades at once with an immediate prorated invoice', function (): void {
    $http = new RecordingStripeHttpClient([stripeSubscriptionOn('price_pro'), stripeSubscriptionOn('price_max')]);

    $subscription = stripeProvider($http)->changePlan('sub_1', Plan::Max);

    expect($subscription->plan)->toBe(Plan::Max)
        ->and($http->requests)->toHaveCount(2)
        ->and($http->requests[1]['method'])->toBe('post')
        ->and($http->requests[1]['url'])->toEndWith('/v1/subscriptions/sub_1')
        ->and($http->requests[1]['params'])->toBe([
            'items'              => [['id' => 'si_1', 'price' => 'price_max']],
            'proration_behavior' => 'always_invoice',
            'payment_behavior'   => 'pending_if_incomplete',
            'expand'             => ['latest_invoice'],
        ]);
});

test('schedules a downgrade for the next renewal', function (): void {
    $http = new RecordingStripeHttpClient([
        stripeSubscriptionOn('price_max'),
        ['id' => 'sub_sched_1', 'object' => 'subscription_schedule', 'phases' => [['start_date' => 1798761600, 'end_date' => 1801440000]]],
        ['id' => 'sub_sched_1', 'object' => 'subscription_schedule'],
        stripeSubscriptionOn('price_max', 'sub_sched_1'),
    ]);

    $subscription = stripeProvider($http)->changePlan('sub_1', Plan::Pro);

    expect($subscription->plan)->toBe(Plan::Max)
        ->and($http->requests[1]['url'])->toEndWith('/v1/subscription_schedules')
        ->and($http->requests[1]['params'])->toBe(['from_subscription' => 'sub_1'])
        ->and($http->requests[2]['url'])->toEndWith('/v1/subscription_schedules/sub_sched_1')
        ->and($http->requests[2]['params'])->toBe([
            'end_behavior'       => 'release',
            'proration_behavior' => 'none',
            'phases'             => [
                ['items' => [['price' => 'price_max', 'quantity' => 1]], 'start_date' => 1798761600, 'end_date' => 1801440000],
                ['items' => [['price' => 'price_pro', 'quantity' => 1]], 'duration' => ['interval' => 'month', 'interval_count' => 1]],
            ],
        ]);
});

test('choosing the current plan withdraws a scheduled downgrade', function (): void {
    $http = new RecordingStripeHttpClient([
        stripeSubscriptionOn('price_max', 'sub_sched_1'),
        ['id' => 'sub_sched_1', 'object' => 'subscription_schedule', 'status' => 'released'],
        stripeSubscriptionOn('price_max'),
    ]);

    expect(stripeProvider($http)->changePlan('sub_1', Plan::Max)->plan)->toBe(Plan::Max)
        ->and($http->requests)->toHaveCount(3)
        ->and($http->requests[1]['url'])->toEndWith('/v1/subscription_schedules/sub_sched_1/release');
});

test('accepts only an https link to Stripe-hosted Checkout', function (string $url, bool $accepted): void {
    expect(StripeBillingProvider::isHostedCheckoutUrl($url))->toBe($accepted);
})->with([
    'stripe checkout'   => ['https://checkout.stripe.com/c/pay/cs_test_1#abc', true],
    'plain http'        => ['http://checkout.stripe.com/c/pay/cs_test_1', false],
    'other host'        => ['https://evil.example/c/pay/cs_test_1', false],
    'lookalike host'    => ['https://checkout.stripe.com.evil.example/c/pay', false],
    'subdomain'         => ['https://x.checkout.stripe.com/c/pay', false],
    'credentials trick' => ['https://checkout.stripe.com@evil.example/c/pay', false],
    'with port'         => ['https://checkout.stripe.com:8443/c/pay', false],
    'javascript'        => ['javascript:alert(1)', false],
    'relative'          => ['/account/billing', false],
    'empty'             => ['', false],
]);

test('refuses a checkout session whose URL is not Stripe-hosted Checkout', function (): void {
    $owner = User::factory()->create();
    $http  = new RecordingStripeHttpClient([
        ['object' => 'list', 'data' => [], 'has_more' => false],
        [
            'id'     => 'cs_test_1',
            'object' => 'checkout.session',
            'url'    => 'https://evil.example/c/pay/cs_test_1',
        ],
    ]);

    expect(fn (): CheckoutSession => stripeProvider($http)->createCheckoutSession($owner, 'cus_123', Plan::Pro, 'https://a.test', 'https://b.test'))
        ->toThrow(UnexpectedValueException::class);
});

test("expires the owner's other open checkout sessions first", function (): void {
    $owner = User::factory()->create();
    $http  = new RecordingStripeHttpClient([
        ['object' => 'list', 'has_more' => false, 'data' => [
            ['id' => 'cs_old_1', 'object' => 'checkout.session', 'status' => 'open'],
            ['id' => 'cs_old_2', 'object' => 'checkout.session', 'status' => 'open'],
        ]],
        ['id' => 'cs_old_1', 'object' => 'checkout.session', 'status' => 'expired'],
        ['id' => 'cs_old_2', 'object' => 'checkout.session', 'status' => 'expired'],
        ['id' => 'cs_new', 'object' => 'checkout.session', 'url' => 'https://checkout.stripe.com/c/pay/cs_new'],
    ]);

    $session = stripeProvider($http)->createCheckoutSession($owner, 'cus_123', Plan::Pro, 'https://a.test', 'https://b.test');

    expect($session->id)->toBe('cs_new')
        ->and($http->requests[0]['method'])->toBe('get')
        ->and($http->requests[0]['params'])->toBe(['customer' => 'cus_123', 'status' => 'open', 'limit' => 100])
        ->and($http->requests[1]['url'])->toEndWith('/v1/checkout/sessions/cs_old_1/expire')
        ->and($http->requests[2]['url'])->toEndWith('/v1/checkout/sessions/cs_old_2/expire')
        ->and($http->requests[3]['url'])->toEndWith('/v1/checkout/sessions');
});
