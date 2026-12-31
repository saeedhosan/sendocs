<?php

declare(strict_types=1);

use App\Auth\Notifications\VerifyEmailNotification;
use App\Auth\Notifications\WelcomeNotification;
use App\Auth\Services\CsrfTokenService;
use App\Auth\Services\SecureToken;
use App\Auth\Services\SessionService;
use App\Billing\Plan;
use App\Billing\Stripe\StripePriceCatalog;
use App\Models\DocumentRequest;
use App\Models\Session;
use App\Models\Subscription;
use App\Models\User;
use Illuminate\Support\Facades\Auth;
use Illuminate\Support\Facades\Cookie;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Facades\Notification;
use Illuminate\Support\Str;
use Illuminate\Testing\TestResponse;
use Laravel\Passport\AccessToken;
use Laravel\Passport\ClientRepository;
use Laravel\Passport\RefreshToken;
use Laravel\Passport\Token;
use Symfony\Component\HttpFoundation\Cookie as SymfonyCookie;
use Tests\Support\FakeStripe;
use Tests\Support\GoogleToken;

/**
 * The name of the owner session cookie.
 */
function sessionCookieName(): string
{
    return (string) config('session.owner_cookie.name');
}

/**
 * Sign in through the API, keep the raw cookie value, and return the row.
 *
 * The raw value comes back because a test sometimes has to drive two devices in
 * one run, and the signIn() helper in ResolveSessionTest can only leave the
 * newest cookie in the jar.
 *
 * @return array{0: Session, 1: string}
 */
function signInAndKeepToken(string $email = 'ada@example.com', string $password = 'analytical-engine'): array
{
    $response = test()->postJson('/api/v1/auth/login', [
        'email'    => $email,
        'password' => $password,
    ]);

    $response->assertOk();

    $token = $response->getCookie(sessionCookieName(), decrypt: false)->getValue();

    test()->withUnencryptedCookies([sessionCookieName() => $token]);
    Auth::forgetGuards();

    // Two sign-ins in the same second share a created_at, so the row is found by
    // the hash of the cookie just issued rather than by ordering.
    return [Session::query()->where('token_hash', SecureToken::hash($token))->first(), $token];
}

/**
 * Stub Google answering with a correctly signed token.
 *
 * Every test owns its stubs because a second Http::fake() would never be
 * reached: Laravel keeps the first stub that matches a url.
 *
 * @param  array<string, mixed>  $claims
 */
function fakeGoogle(array $claims = [], ?OpenSSLAsymmetricKey $key = null, ?array $response = null, int $status = 200): void
{
    Http::fake([
        'oauth2.googleapis.com/token' => Http::response(
            $response ?? ['id_token' => GoogleToken::idToken($claims, $key)],
            $status,
        ),
        'www.googleapis.com/oauth2/v3/certs' => Http::response(GoogleToken::jwks()),
    ]);
}

/**
 * Carry the cookies from a response into later requests, the way a browser's
 * cookie jar does.
 *
 * Each test request is built fresh, so a flow that spans several of them has to
 * pass the cookies on itself. The API does not encrypt its own cookies: the
 * value the browser holds is the value it presents.
 */
function keepCookiesFrom(TestResponse $response): void
{
    foreach ($response->headers->getCookies() as $cookie) {
        test()->withUnencryptedCookie($cookie->getName(), $cookie->getValue());
    }
}

/**
 * Present one saved session cookie as the current device.
 *
 * The cookie jar holds one session at a time, so a test that drives two devices
 * switches between them with this. The guard is forgotten because it caches the
 * caller it resolved for the request it saw first.
 */
function useDevice(string $sessionToken): void
{
    test()->withUnencryptedCookies([sessionCookieName() => $sessionToken]);
    Auth::forgetGuards();
}

/**
 * The CSRF token a session expects, derived the way the API derives it.
 */
function csrfFor(Session $session): string
{
    return app(CsrfTokenService::class)->derive($session->getKey());
}

/**
 * The raw token behind the cookie SessionService has just queued.
 *
 * This is the only way to sign in an account that cannot use the password login,
 * such as one that only ever signed in through an identity provider.
 */
function queuedSessionToken(): string
{
    $queued = collect(Cookie::getQueuedCookies())
        ->first(fn (SymfonyCookie $cookie): bool => $cookie->getName() === sessionCookieName());

    expect($queued)->not->toBeNull();

    return $queued->getValue();
}

/**
 * Issue a session for an owner without going through a sign-in endpoint.
 */
function issueSessionFor(User $user): Session
{
    return app(SessionService::class)->issue($user);
}

/**
 * The notification of one class that was queued on demand, for a test to read
 * the raw token back out of its link.
 *
 * @template T of WelcomeNotification|VerifyEmailNotification
 *
 * @param  class-string<T>  $class
 * @return T
 */
function catchNotification(string $class = WelcomeNotification::class): WelcomeNotification|VerifyEmailNotification
{
    $notification = null;

    Notification::assertSentOnDemand(
        $class,
        function (WelcomeNotification|VerifyEmailNotification $sent) use (&$notification): bool {
            $notification = $sent;

            return true;
        },
    );

    return $notification ?? throw new LogicException('The notification was not captured.');
}

/**
 * The raw token from the verification link in a sign-up or resend email.
 *
 * @param  class-string<WelcomeNotification|VerifyEmailNotification>  $class
 */
function rawVerificationToken(string $class = WelcomeNotification::class): string
{
    // The body does not depend on the recipient, so the mail message is built
    // without a database lookup.
    $mail = catchNotification($class)->toMail(new User);

    preg_match('/token=([A-Za-z0-9_-]+)$/', $mail->actionUrl, $matches);

    return $matches[1];
}

/**
 * The fake every Stripe API call in the current test goes to.
 */
function fakeStripe(): FakeStripe
{
    return test()->stripe;
}

/**
 * A Stripe webhook request body signed with the test webhook secret.
 *
 * @param  array<string, mixed>  $object
 * @return array{0: string, 1: string}
 */
function signedStripeEvent(string $type, array $object, ?string $secret = null, ?int $timestamp = null): array
{
    $payload = json_encode(['id' => 'evt_'.Str::random(12), 'object' => 'event', 'type' => $type, 'data' => ['object' => $object]], JSON_THROW_ON_ERROR);
    $timestamp ??= time();
    $signature = hash_hmac('sha256', $timestamp.'.'.$payload, $secret ?? (string) config('cashier.webhook.secret'));

    return [$payload, "t={$timestamp},v1={$signature}"];
}

/**
 * Post a signed Stripe event to the webhook endpoint.
 *
 * @param  array<string, mixed>  $object
 */
function postStripeEvent(string $type, array $object): TestResponse
{
    [$payload, $signature] = signedStripeEvent($type, $object);

    return test()->call('POST', '/api/v1/billing/webhooks/stripe', server: [
        'CONTENT_TYPE'          => 'application/json',
        'HTTP_STRIPE_SIGNATURE' => $signature,
    ], content: $payload);
}

/**
 * Give an owner a Cashier subscription to a paid plan; active unless the
 * attributes say otherwise.
 *
 * @param  array<string, mixed>  $attributes
 */
function subscribe(User $owner, Plan $plan = Plan::Pro, array $attributes = []): Subscription
{
    $subscription = Subscription::factory()->plan($plan)->create(['user_id' => $owner->getKey(), ...$attributes]);

    // An explicit price override is deliberately not a known plan price.
    if (! array_key_exists('stripe_price', $attributes)) {
        app(StripePriceCatalog::class)->rememberPrice((string) $subscription->stripe_price, $plan);
    }

    $owner->unsetRelation('subscriptions');

    return $subscription;
}

/**
 * A Stripe subscription object as the API and webhooks return it.
 *
 * @param  array<string, mixed>  $overrides
 * @return array<string, mixed>
 */
function stripeSubscriptionObject(
    string $id,
    string $customer,
    string $price = 'price_pro',
    array $overrides = [],
    ?int $periodStart = null,
    string $itemId = 'si_test',
): array {
    $periodStart ??= now()->subDays(3)->getTimestamp();

    return [
        'id'                   => $id,
        'object'               => 'subscription',
        'customer'             => $customer,
        'status'               => 'active',
        'cancel_at_period_end' => false,
        'cancel_at'            => null,
        'canceled_at'          => null,
        'trial_end'            => null,
        'schedule'             => null,
        'metadata'             => ['type' => 'default'],
        'items'                => [
            'object' => 'list',
            'data'   => [[
                'id'                   => $itemId,
                'object'               => 'subscription_item',
                'quantity'             => 1,
                'current_period_start' => $periodStart,
                'current_period_end'   => $periodStart + 30 * 86_400,
                'price'                => [
                    'id'        => $price,
                    'object'    => 'price',
                    'product'   => 'prod_sendocs',
                    'recurring' => ['interval' => 'month', 'interval_count' => 1],
                ],
            ]],
        ],
        ...$overrides,
    ];
}

/**
 * The Stripe object for a local subscription, with its own ids.
 *
 * @param  array<string, mixed>  $overrides
 * @return array<string, mixed>
 */
function stripeObjectFor(Subscription $subscription, array $overrides = [], ?string $price = null): array
{
    return stripeSubscriptionObject(
        $subscription->stripe_id,
        (string) ($subscription->owner->stripe_id ?? 'cus_test'),
        $price ?? (string) $subscription->stripe_price,
        $overrides,
        $subscription->current_period_start?->getTimestamp(),
        (string) $subscription->items()->value('stripe_id'),
    );
}

/**
 * Sign the owner in on this test's client and return their CSRF token.
 */
function billingCsrfFor(User $owner): string
{
    $session = app(SessionService::class)->issue($owner);
    test()->withCredentials();
    useDevice(queuedSessionToken());

    return app(CsrfTokenService::class)->derive($session->getKey());
}

/**
 * Stripe's answer for opening the Customer Portal.
 */
function stubStripePortal(string $url = 'https://billing.stripe.com/p/session/test_1'): FakeStripe
{
    return fakeStripe()->on('POST /v1/billing_portal/sessions', ['id' => 'bps_1', 'object' => 'billing_portal.session', 'url' => $url]);
}

/**
 * Call an owner billing endpoint as the owner.
 *
 * @param  array<string, mixed>  $payload
 */
function postBillingAs(User $owner, string $url, array $payload = []): TestResponse
{
    return test()->postJson($url, $payload, ['X-CSRF-Token' => billingCsrfFor($owner)]);
}

/**
 * Stripe's answers for starting a Checkout session.
 */
function stubStripeCheckout(string $url = 'https://checkout.stripe.com/c/pay/cs_test_1', string $customer = 'cus_new'): FakeStripe
{
    return fakeStripe()
        ->on('GET /v1/prices', ['object' => 'list', 'data' => [
            ['id' => 'price_pro', 'object' => 'price', 'active' => true, 'currency' => 'usd', 'unit_amount' => 1000, 'metadata' => ['sendocs_plan' => 'pro'], 'recurring' => ['interval' => 'month', 'interval_count' => 1]],
            ['id' => 'price_max', 'object' => 'price', 'active' => true, 'currency' => 'usd', 'unit_amount' => 2000, 'metadata' => ['sendocs_plan' => 'max'], 'recurring' => ['interval' => 'month', 'interval_count' => 1]],
        ], 'has_more' => false])
        ->on('POST /v1/customers', ['id' => $customer, 'object' => 'customer'])
        ->on('GET /v1/customers/*', ['id' => $customer, 'object' => 'customer'])
        ->on('GET /v1/subscriptions', ['object' => 'list', 'data' => [], 'has_more' => false])
        ->on('GET /v1/checkout/sessions', ['object' => 'list', 'data' => [], 'has_more' => false])
        ->on('POST /v1/checkout/sessions', ['id' => 'cs_test_1', 'object' => 'checkout.session', 'url' => $url]);
}

/**
 * Post a signed subscription event. The webhook reads the subscription back
 * from Stripe, which answers with $current, or the event's own object.
 *
 * @param  array<string, mixed>  $object
 * @param  array<string, mixed>|null  $current
 */
function postSubscriptionEvent(string $type, array $object, ?array $current = null): TestResponse
{
    $route = 'GET /v1/subscriptions/'.$object['id'];

    $current ??= $object;
    $priceId = (string) ($current['items']['data'][0]['price']['id'] ?? 'price_pro');

    $plan = match ($priceId) {
        'price_pro' => Plan::Pro,
        'price_max' => Plan::Max,
        default     => null,
    };

    if ($plan instanceof Plan) {
        app(StripePriceCatalog::class)->rememberPrice($priceId, $plan);
    }

    fakeStripe()->forget($route)->on($route, $current);

    return postStripeEvent($type, $object);
}

/**
 * Add an item with an uploaded PDF to the request.
 */
function uploadMcpDocument(DocumentRequest $request, string $label): void
{
    $request->items()->create(['label' => $label, 'position' => (int) $request->items()->max('position') + 1])->document()->create([
        'storage_key'   => 'private/random-key',
        'original_name' => mb_strtolower($label).'.pdf',
        'mime_type'     => 'application/pdf',
        'size_bytes'    => 1024,
        'sha256'        => hash('sha256', $label),
        'uploaded_at'   => now(),
    ]);
}

/**
 * Turn the MCP server on, with a signing key pair made once per test process.
 */
function enableMcp(): void
{
    static $keys = null;

    if ($keys === null) {
        $key = openssl_pkey_new(['private_key_bits' => 2048, 'private_key_type' => OPENSSL_KEYTYPE_RSA]);
        openssl_pkey_export($key, $private);
        $keys = ['passport.private_key' => $private, 'passport.public_key' => openssl_pkey_get_details($key)['key']];
    }

    config(['mcp.enabled' => true, ...$keys]);
}

/**
 * A signed MCP access token for the owner.
 *
 * @param  list<string>  $scopes
 */
function mcpTokenFor(User $owner, array $scopes = ['mcp:use']): string
{
    app(ClientRepository::class)->createPersonalAccessGrantClient('Test client', 'users');

    return $owner->createToken('Test', $scopes)->accessToken;
}

/**
 * The owner as an MCP call with the write scope sees them.
 */
function withMcpWriteScope(User $owner): User
{
    return $owner->withAccessToken(new AccessToken(['oauth_scopes' => ['mcp:use', 'mcp:write']]));
}

/**
 * Send one JSON-RPC message to the MCP server.
 *
 * @param  array<string, mixed>  $params
 */
function postMcp(string $method, array $params = [], ?string $token = null): TestResponse
{
    return test()->postJson(
        '/mcp',
        ['jsonrpc' => '2.0', 'id' => 1, 'method' => $method, 'params' => (object) $params],
        $token === null ? [] : ['Authorization' => 'Bearer '.$token],
    );
}

/**
 * Store an access token for the owner, with the refresh token issued beside it, and
 * return the app's id.
 *
 * @param  array<string, mixed>  $accessToken
 */
function storeOAuthTokens(User $owner, string $id, array $accessToken = [], string $appName = 'AI app'): string
{
    $client = app(ClientRepository::class)->createAuthorizationCodeGrantClient($appName, ['https://app.example/callback'], confidential: false);

    Token::query()->create([
        'id'         => $id,
        'user_id'    => $owner->getKey(),
        'client_id'  => $client->getKey(),
        'scopes'     => ['mcp:use'],
        'revoked'    => false,
        'expires_at' => now()->addHour(),
        ...$accessToken,
    ]);

    RefreshToken::query()->create([
        'id'              => 'refresh-'.$id,
        'access_token_id' => $id,
        'revoked'         => false,
        'expires_at'      => now()->addDays(30),
    ]);

    return $client->getKey();
}
