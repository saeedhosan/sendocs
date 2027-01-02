<?php

declare(strict_types=1);

use App\Models\User;
use Illuminate\Testing\TestResponse;

const MCP_CALLBACK = 'https://app.example/callback';

beforeEach(function (): void {
    enableMcp();
    config(['app.web_url' => 'https://web.example']);
    $this->owner    = User::factory()->create();
    $this->verifier = str_repeat('v', 64);
});

function registerMcpApp(string $redirectUri = MCP_CALLBACK): TestResponse
{
    return test()->postJson('/oauth/register', ['client_name' => 'AI app', 'redirect_uris' => [$redirectUri]]);
}

/**
 * The query an app sends the browser to /oauth/authorize with.
 *
 * @param  array<string, string|null>  $overrides
 */
function mcpAuthorizationQuery(string $clientId, array $overrides = []): string
{
    $query = [
        'response_type'         => 'code',
        'client_id'             => $clientId,
        'redirect_uri'          => MCP_CALLBACK,
        'scope'                 => 'mcp:use',
        'state'                 => 'app-state',
        'code_challenge'        => rtrim(strtr(base64_encode(hash('sha256', test()->verifier, true)), '+/', '-_'), '='),
        'code_challenge_method' => 'S256',
        ...$overrides,
    ];
    ksort($query);

    return http_build_query($query);
}

/**
 * Answer the approval page as the owner, and return the query sent to the app.
 *
 * @param  array<string, string>  $query
 * @return array<string, string>
 */
function answerMcpApp(string $clientId, bool $approved, array $query = []): array
{
    $url = test()->postJson(
        '/api/v1/mcp/authorization?'.mcpAuthorizationQuery($clientId, $query),
        ['approved' => $approved],
        ['X-CSRF-Token' => billingCsrfFor(test()->owner)],
    )->assertOk()->json('redirectUrl');

    expect($url)->toStartWith(MCP_CALLBACK.'?');
    parse_str((string) parse_url((string) $url, PHP_URL_QUERY), $query);

    return $query;
}

/**
 * @param  array<string, string>  $input
 */
function requestMcpToken(string $clientId, array $input): TestResponse
{
    return test()->post('/oauth/token', ['client_id' => $clientId, ...$input]);
}

/**
 * Exchange an approved code for tokens.
 *
 * @param  array<string, string>  $query
 */
function connectMcpApp(string $clientId, ?string $verifier = null, array $query = []): TestResponse
{
    return requestMcpToken($clientId, [
        'grant_type'    => 'authorization_code',
        'redirect_uri'  => MCP_CALLBACK,
        'code'          => answerMcpApp($clientId, approved: true, query: $query)['code'],
        'code_verifier' => $verifier ?? test()->verifier,
    ]);
}

it('leads an unauthorized client to every endpoint it needs', function (): void {
    preg_match('/resource_metadata="([^"]+)"/', (string) postMcp('ping')->headers->get('WWW-Authenticate'), $matches);

    $server = $this->getJson($matches[1])
        ->assertOk()
        ->assertJsonPath('scopes_supported', ['mcp:use', 'mcp:write', 'mcp:files', 'mcp:account'])
        ->json('authorization_servers.0');

    $this->getJson($server.'/.well-known/oauth-authorization-server')
        ->assertOk()
        ->assertJson([
            'authorization_endpoint'           => url('/oauth/authorize'),
            'token_endpoint'                   => url('/oauth/token'),
            'registration_endpoint'            => url('/oauth/register'),
            'code_challenge_methods_supported' => ['S256'],
            'scopes_supported'                 => ['mcp:use', 'mcp:write', 'mcp:files', 'mcp:account'],
        ]);
});

it('connects an app from registration to a tool call', function (): void {
    $clientId = registerMcpApp()->assertCreated()->json('client_id');
    $query    = mcpAuthorizationQuery($clientId);

    $this->get('/oauth/authorize?'.$query)->assertRedirect('https://web.example/connect-app?'.$query);

    billingCsrfFor($this->owner);
    $this->getJson('/api/v1/mcp/authorization?'.$query)
        ->assertOk()
        ->assertExactJson(['appName' => 'AI app', 'redirectUri' => MCP_CALLBACK, 'canWrite' => false, 'canReadFiles' => false, 'canViewAccount' => false]);

    // Counted from the real clock, so a second can pass before the response.
    $tokens = connectMcpApp($clientId)->assertOk()
        ->assertJsonPath('expires_in', fn (int $seconds): bool => $seconds > 3590 && $seconds <= 3600)
        ->json();

    postMcp('tools/list', token: $tokens['access_token'])->assertOk();
});

it('lets an app change requests once the owner approves the write scope', function (): void {
    $app   = registerMcpApp()->assertJsonPath('scope', 'mcp:use mcp:write mcp:files mcp:account')->json();
    $scope = ['scope' => $app['scope']];

    billingCsrfFor($this->owner);
    $this->getJson('/api/v1/mcp/authorization?'.mcpAuthorizationQuery($app['client_id'], $scope))
        ->assertOk()
        ->assertJsonPath('canWrite', true)
        ->assertJsonPath('canReadFiles', true)
        ->assertJsonPath('canViewAccount', true);

    $token = connectMcpApp($app['client_id'], query: $scope)->assertOk()->json('access_token');

    postMcp('tools/call', [
        'name'      => 'requests_create',
        'arguments' => ['title' => 'Tax', 'items' => [['label' => 'Passport']]],
    ], $token)->assertJsonPath('result.structuredContent.request.title', 'Tax');
});

it("returns the state with the owner's answer", function (bool $approved, string $key): void {
    $query = answerMcpApp(registerMcpApp()->json('client_id'), $approved);

    expect($query)->toHaveKey($key)->toMatchArray(['state' => 'app-state']);
})->with([
    'approved' => [true, 'code'],
    'denied'   => [false, 'error'],
]);

it('replaces the access and refresh tokens on refresh', function (): void {
    $clientId = registerMcpApp()->json('client_id');
    $first    = connectMcpApp($clientId)->json();
    $refresh  = fn (string $token): TestResponse => requestMcpToken($clientId, ['grant_type' => 'refresh_token', 'refresh_token' => $token]);

    $second = $refresh($first['refresh_token'])->assertOk()->json();

    postMcp('ping', token: $second['access_token'])->assertOk();
    postMcp('ping', token: $first['access_token'])->assertUnauthorized();
    $refresh($first['refresh_token'])->assertStatus(400);
});

it('refuses every token of an app once the owner disconnects it', function (): void {
    $clientId = registerMcpApp()->json('client_id');
    $tokens   = connectMcpApp($clientId)->json();
    postMcp('ping', token: $tokens['access_token'])->assertOk();

    $this->deleteJson('/api/v1/account/connected-apps/'.$clientId, headers: ['X-CSRF-Token' => billingCsrfFor($this->owner)])
        ->assertNoContent();

    postMcp('ping', token: $tokens['access_token'])->assertUnauthorized();
    requestMcpToken($clientId, ['grant_type' => 'refresh_token', 'refresh_token' => $tokens['refresh_token']])->assertStatus(400);
});

it('refuses a code without the matching PKCE verifier', function (): void {
    connectMcpApp(registerMcpApp()->json('client_id'), verifier: str_repeat('x', 64))->assertStatus(400);
});

it('refuses an invalid authorization request', function (array $overrides): void {
    $query = mcpAuthorizationQuery(registerMcpApp()->json('client_id'), $overrides);
    billingCsrfFor($this->owner);

    $this->getJson('/api/v1/mcp/authorization?'.$query)
        ->assertStatus(400)
        ->assertJsonPath('error.code', 'invalid_authorization_request');
})->with([
    'unknown app'        => [['client_id' => 'unknown']],
    'other redirect URI' => [['redirect_uri' => 'https://evil.example/callback']],
    'unknown scope'      => [['scope' => 'admin']],
    'no PKCE'            => [['code_challenge' => null, 'code_challenge_method' => null]],
    'plain PKCE'         => [['code_challenge_method' => 'plain']],
]);

it('needs a signed-in owner and a CSRF token to approve', function (): void {
    $url = '/api/v1/mcp/authorization?'.mcpAuthorizationQuery(registerMcpApp()->json('client_id'));

    $this->postJson($url, ['approved' => true])->assertUnauthorized();

    billingCsrfFor($this->owner);
    $this->postJson($url, ['approved' => true])->assertForbidden()->assertJsonPath('error.code', 'csrf_failed');
});

it('registers only safe redirect URIs', function (string $redirectUri, int $status): void {
    registerMcpApp($redirectUri)->assertStatus($status);
})->with([
    'https'          => ['https://app.example/callback', 201],
    'this computer'  => ['http://localhost:51234/callback', 201],
    'loopback IP'    => ['http://127.0.0.1:51234/callback', 201],
    'desktop app'    => ['cursor://anysphere.cursor-mcp/oauth/callback', 201],
    'plain http'     => ['http://app.example/callback', 400],
    'lookalike host' => ['http://localhost.evil.example/callback', 400],
    'script'         => ['javascript://app.example/%0aalert(1)', 400],
]);

it('limits registration per address', function (): void {
    foreach (range(1, 10) as $ignored) {
        registerMcpApp()->assertCreated();
    }

    registerMcpApp()->assertTooManyRequests();
});

it('hides every OAuth route while the flag is off', function (string $method, string $url): void {
    config(['mcp.enabled' => false]);
    billingCsrfFor($this->owner);

    $this->json($method, $url)->assertNotFound();
})->with([
    ['GET', '/.well-known/oauth-protected-resource/mcp'],
    ['GET', '/.well-known/oauth-authorization-server'],
    ['POST', '/oauth/register'],
    ['GET', '/oauth/authorize'],
    ['POST', '/oauth/token'],
    ['GET', '/api/v1/mcp/authorization'],
]);
