<?php

declare(strict_types=1);

use App\Models\User;
use Laravel\Passport\Passport;
use Laravel\Passport\Token;

beforeEach(function (): void {
    enableMcp();
    $this->owner = User::factory()->create();
});

afterEach(function (): void {
    Passport::$personalAccessTokensExpireIn = null;
});

it('answers a client with a valid token', function (): void {
    postMcp('ping', token: mcpTokenFor($this->owner))
        ->assertOk()
        ->assertJsonPath('id', 1)
        ->assertJsonMissingPath('error');
});

it('is hidden while the flag is off', function (): void {
    $token = mcpTokenFor($this->owner);
    config(['mcp.enabled' => false]);

    postMcp('ping', token: $token)->assertNotFound()->assertJsonPath('error.code', 'not_found');
});

it('refuses a token that cannot be used', function (Closure $token): void {
    postMcp('ping', token: $token($this->owner))
        ->assertUnauthorized()
        ->assertJsonPath('error.code', 'unauthenticated')
        ->assertHeader('WWW-Authenticate');
})->with([
    'missing' => fn (): null => null,
    'invalid' => fn (): string => 'not-a-token',
    'expired' => function (User $owner): string {
        Passport::personalAccessTokensExpireIn(now()->subMinute());

        return mcpTokenFor($owner);
    },
    'revoked' => function (User $owner): string {
        $token = mcpTokenFor($owner);
        Token::query()->update(['revoked' => true]);

        return $token;
    },
    'of a deleted account' => function (User $owner): string {
        $token = mcpTokenFor($owner);
        $owner->delete();

        return $token;
    },
]);

it('answers 401 to a client that sends no Accept header', function (string $method, string $path): void {
    $this->call($method, $path)->assertUnauthorized()->assertJsonPath('error.code', 'unauthenticated');
})->with([
    'MCP'       => ['POST', '/mcp'],
    'owner API' => ['GET', '/api/v1/account/usage'],
]);

it('refuses a token without the MCP scope', function (): void {
    Passport::defaultScopes('');

    postMcp('ping', token: mcpTokenFor($this->owner, scopes: []))
        ->assertForbidden()
        ->assertJsonPath('error.code', 'forbidden');
});

it('does not accept the owner cookie', function (): void {
    issueSessionFor($this->owner);
    $this->withCredentials();
    useDevice(queuedSessionToken());

    postMcp('ping')->assertUnauthorized();
});

it('does not accept an MCP token on the owner API', function (): void {
    $this->getJson('/api/v1/requests', ['Authorization' => 'Bearer '.mcpTokenFor($this->owner)])->assertUnauthorized();
});

it('limits calls per owner', function (): void {
    $token = mcpTokenFor($this->owner);

    postMcp('ping', token: $token)->assertHeader('X-RateLimit-Limit', '120');
});
