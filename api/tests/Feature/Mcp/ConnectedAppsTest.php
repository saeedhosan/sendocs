<?php

declare(strict_types=1);

use App\Auth\Services\AccountTokenService;
use App\Mcp\Services\FilePermissions;
use App\Models\AccountToken;
use App\Models\Document;
use App\Models\User;
use Database\Factories\DocumentRequestFactory;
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

it('keeps apps connected when the password changes', function (): void {
    storeOAuthTokens($this->owner, 'kept', appName: 'Kept');

    $this->postJson('/api/v1/auth/password/change', [
        'currentPassword' => 'analytical-engine',
        'password'        => 'difference-engine',
    ], ['X-CSRF-Token' => billingCsrfFor($this->owner)])->assertNoContent();

    expect(connectedAppNames($this->owner))->toBe(['Kept']);
});

it('keeps apps connected when the password is reset', function (): void {
    storeOAuthTokens($this->owner, 'kept', appName: 'Kept');
    $token = app(AccountTokenService::class)->issue($this->owner, AccountToken::PURPOSE_PASSWORD_RESET);

    $this->postJson('/api/v1/auth/password/reset', ['token' => $token, 'password' => 'difference-engine'])->assertOk();

    expect(connectedAppNames($this->owner))->toBe(['Kept']);
});

/**
 * Let the app read a new file of the owner, and return the file.
 */
function allowAppFile(User $owner, string $appId, string $label): Document
{
    $request = DocumentRequestFactory::new()->for($owner, 'owner')->create(['title' => 'Apartment rental']);
    uploadMcpDocument($request, $label);
    $document    = Document::query()->where('original_name', mb_strtolower($label).'.pdf')->sole();
    $permissions = app(FilePermissions::class);
    $permissions->answer($owner, $appId, $document, $permissions->ask($owner, $appId, $document), true);

    return $document;
}

it('lists the files each app may read', function (): void {
    $appId = storeOAuthTokens($this->owner, 'reader', appName: 'Reader');
    storeOAuthTokens($this->owner, 'other', ['created_at' => now()->subDay()], 'Other');
    $document = allowAppFile($this->owner, $appId, 'Statement');
    allowAppFile(User::factory()->create(), $appId, 'Foreign');

    billingCsrfFor($this->owner);

    $this->getJson('/api/v1/account/connected-apps')->assertOk()
        ->assertJsonPath('data.0.files', [['id' => $document->getKey(), 'name' => 'statement.pdf', 'requestTitle' => 'Apartment rental']])
        ->assertJsonPath('data.1.files', []);
});

it('removes one file from one app', function (): void {
    $appId   = storeOAuthTokens($this->owner, 'reader');
    $otherId = storeOAuthTokens($this->owner, 'other');
    $removed = allowAppFile($this->owner, $appId, 'Statement');
    $kept    = allowAppFile($this->owner, $appId, 'Passport');

    $permissions = app(FilePermissions::class);
    $permissions->answer($this->owner, $otherId, $removed, $permissions->ask($this->owner, $otherId, $removed), true);

    $this->deleteJson("/api/v1/account/connected-apps/{$appId}/files/{$removed->getKey()}", headers: ['X-CSRF-Token' => billingCsrfFor($this->owner)])
        ->assertNoContent();

    expect($permissions->allows($this->owner, $appId, $removed))->toBeFalse()
        ->and($permissions->allows($this->owner, $appId, $kept))->toBeTrue()
        ->and($permissions->allows($this->owner, $otherId, $removed))->toBeTrue();
});

it("does not remove a file from another owner's app, or without a CSRF token", function (): void {
    $other    = User::factory()->create();
    $appId    = storeOAuthTokens($other, 'foreign');
    $document = allowAppFile($other, $appId, 'Statement');
    $url      = "/api/v1/account/connected-apps/{$appId}/files/{$document->getKey()}";

    $this->deleteJson($url, headers: ['X-CSRF-Token' => billingCsrfFor($this->owner)])->assertNoContent();

    billingCsrfFor($other);
    $this->deleteJson($url)->assertForbidden();

    expect(app(FilePermissions::class)->allows($other, $appId, $document))->toBeTrue();
});
