<?php

declare(strict_types=1);

use App\Auth\Notifications\GoogleConnectedNotification;
use App\Models\AuthIdentity;
use App\Models\Session;
use App\Models\User;
use Illuminate\Support\Facades\Auth;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\Hash;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Facades\Notification;
use Illuminate\Testing\TestResponse;
use Tests\Support\GoogleToken;

beforeEach(function (): void {
    Notification::fake();
    Cache::flush();
    $this->withCredentials();

    config()->set('services.google.client_id', GoogleToken::CLIENT_ID);
    config()->set('services.google.client_secret', 'test-client-secret');
    config()->set('services.google.redirect_uri', 'http://localhost:3000/auth/google/callback');

    // The Google address in the fake token is owner@example.com, so it differs
    // from this login email.
    $this->owner = User::factory()->create([
        'name'     => 'Ada Lovelace',
        'email'    => 'ada@example.com',
        'password' => Hash::make('analytical-engine'),
    ]);
    [$this->session] = signInAndKeepToken();
});

function startConnecting(string $password = 'analytical-engine'): TestResponse
{
    return test()->postJson('/api/v1/auth/oauth/google/connect', ['password' => $password], [
        'X-CSRF-Token' => csrfFor(test()->session),
    ]);
}

/**
 * Start connecting, keep the browser cookie, and return the state.
 */
function connectionState(): string
{
    $response = startConnecting()->assertOk();
    keepCookiesFrom($response);
    Auth::forgetGuards();

    parse_str((string) parse_url($response->json('authUrl'), PHP_URL_QUERY), $query);

    return $query['state'];
}

function finishGoogle(string $state): TestResponse
{
    return test()->getJson('/api/v1/auth/oauth/google/callback?'.http_build_query(['code' => 'code', 'state' => $state]));
}

it('connects Google, so both sign-in methods open the same account', function (): void {
    fakeGoogle();

    finishGoogle(connectionState())
        ->assertOk()
        ->assertJsonPath('user.id', $this->owner->getKey())
        ->assertJsonPath('user.name', 'Ada Lovelace')
        ->assertJsonPath('user.email', 'ada@example.com')
        ->assertJsonPath('user.hasPassword', true)
        ->assertJsonPath('user.googleConnected', true);

    // Connecting keeps the current session rather than issuing another.
    expect(Session::query()->sole()->getKey())->toBe($this->session->getKey());

    Notification::assertCount(1);
    Notification::assertSentOnDemand(
        GoogleConnectedNotification::class,
        fn (GoogleConnectedNotification $sent, array $channels, object $to): bool => $to->routes['mail'] === 'ada@example.com',
    );

    $start = $this->getJson('/api/v1/auth/oauth/google')->assertOk();
    keepCookiesFrom($start);
    parse_str((string) parse_url($start->json('authUrl'), PHP_URL_QUERY), $query);

    finishGoogle($query['state'])->assertOk()->assertJsonPath('user.id', $this->owner->getKey());
    signInAndKeepToken();

    expect(User::query()->count())->toBe(1);
});

it('asks for the right password before going to Google', function (): void {
    startConnecting('not-the-password')
        ->assertStatus(401)
        ->assertJsonPath('error.code', 'invalid_credentials');
});

it('connects nothing to another owner, or without a session', function (bool $signedIn): void {
    fakeGoogle();
    $state = connectionState();

    if ($signedIn) {
        User::factory()->create(['email' => 'grace@example.com', 'password' => Hash::make('analytical-engine')]);
        signInAndKeepToken('grace@example.com');
    } else {
        useDevice('');
    }

    finishGoogle($state)->assertStatus(400)->assertJsonPath('error.code', 'oauth_failed');

    expect(AuthIdentity::query()->count())->toBe(0);
    Http::assertNothingSent();
    Notification::assertNothingSent();
})->with(['another owner' => [true], 'signed out' => [false]]);

it('refuses a Google account that belongs to another owner', function (): void {
    fakeGoogle();
    $other = User::factory()->create();
    AuthIdentity::query()->create([
        'user_id'     => $other->getKey(),
        'provider'    => AuthIdentity::PROVIDER_GOOGLE,
        'provider_id' => 'google-subject-1',
    ]);

    finishGoogle(connectionState())->assertStatus(409)->assertJsonPath('error.code', 'google_account_in_use');

    expect(AuthIdentity::query()->sole()->user_id)->toBe($other->getKey());
    Notification::assertNothingSent();
});

it('allows one Google account per owner', function (): void {
    fakeGoogle();
    $state = connectionState();
    AuthIdentity::query()->create([
        'user_id'     => $this->owner->getKey(),
        'provider'    => AuthIdentity::PROVIDER_GOOGLE,
        'provider_id' => 'first-google-account',
    ]);

    startConnecting()->assertStatus(409)->assertJsonPath('error.code', 'google_already_connected');
    finishGoogle($state)->assertStatus(409)->assertJsonPath('error.code', 'google_already_connected');

    expect(AuthIdentity::query()->sole()->provider_id)->toBe('first-google-account');
});

it('needs a session and a csrf token', function (): void {
    $this->postJson('/api/v1/auth/oauth/google/connect', ['password' => 'analytical-engine'])->assertStatus(403);

    useDevice('');
    $this->postJson('/api/v1/auth/oauth/google/connect', ['password' => 'analytical-engine'])->assertStatus(401);
});
