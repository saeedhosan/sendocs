<?php

declare(strict_types=1);

use App\Auth\Services\AccountTokenService;
use App\Models\AccountToken;
use App\Models\User;
use Illuminate\Support\Facades\Hash;
use Laravel\Passport\RefreshToken;
use Laravel\Passport\Token;

beforeEach(function (): void {
    $this->owner = User::factory()->create(['email' => 'ada@example.com', 'password' => Hash::make('analytical-engine')]);
});

/**
 * The names of the owner's connected apps, as the API lists them.
 *
 * @return list<string>
 */
function connectedAppNames(User $owner): array
{
    billingCsrfFor($owner);

    return array_column(test()->getJson('/api/v1/account/connected-apps')->assertOk()->json('data'), 'name');
}

it('lists the apps that still have access', function (): void {
    storeOAuthTokens($this->owner, 'older', ['created_at' => now()->subDay()], 'Older');
    storeOAuthTokens($this->owner, 'idle', ['expires_at' => now()->subHour()], 'Idle');
    storeOAuthTokens($this->owner, 'revoked', ['revoked' => true], 'Revoked');
    storeOAuthTokens($this->owner, 'expired', appName: 'Expired');
    RefreshToken::query()->whereKey('refresh-expired')->update(['expires_at' => now()->subMinute()]);
    storeOAuthTokens(User::factory()->create(), 'foreign', appName: 'Foreign');

    expect(connectedAppNames($this->owner))->toBe(['Idle', 'Older']);
});

it('disconnects one app and leaves the others', function (): void {
    $appId = storeOAuthTokens($this->owner, 'removed', appName: 'Removed');
    storeOAuthTokens($this->owner, 'kept', appName: 'Kept');

    $this->deleteJson('/api/v1/account/connected-apps/'.$appId, headers: ['X-CSRF-Token' => billingCsrfFor($this->owner)])
        ->assertNoContent();

    expect(connectedAppNames($this->owner))->toBe(['Kept'])
        ->and(Token::query()->find('removed')->revoked)->toBeTrue()
        ->and(RefreshToken::query()->find('refresh-removed')->revoked)->toBeTrue();
});

it("does not touch another owner's connection to the same app", function (): void {
    $other = User::factory()->create();
    $appId = storeOAuthTokens($other, 'foreign', appName: 'Foreign');

    $this->deleteJson('/api/v1/account/connected-apps/'.$appId, headers: ['X-CSRF-Token' => billingCsrfFor($this->owner)])
        ->assertNoContent();

    expect(connectedAppNames($other))->toBe(['Foreign']);
});

it('needs a CSRF token to disconnect', function (): void {
    $appId = storeOAuthTokens($this->owner, 'kept');
    billingCsrfFor($this->owner);

    $this->deleteJson('/api/v1/account/connected-apps/'.$appId)->assertForbidden();
});

it('disconnects every app when the password changes', function (): void {
    storeOAuthTokens($this->owner, 'first');
    storeOAuthTokens($this->owner, 'second');

    $this->postJson('/api/v1/auth/password/change', [
        'currentPassword' => 'analytical-engine',
        'password'        => 'difference-engine',
    ], ['X-CSRF-Token' => billingCsrfFor($this->owner)])->assertNoContent();

    expect(connectedAppNames($this->owner))->toBe([]);
});

it('disconnects every app when the password is reset', function (): void {
    storeOAuthTokens($this->owner, 'first');
    $token = app(AccountTokenService::class)->issue($this->owner, AccountToken::PURPOSE_PASSWORD_RESET);

    $this->postJson('/api/v1/auth/password/reset', ['token' => $token, 'password' => 'difference-engine'])->assertOk();

    expect(connectedAppNames($this->owner))->toBe([]);
});
