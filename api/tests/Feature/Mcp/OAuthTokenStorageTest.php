<?php

declare(strict_types=1);

use App\Models\User;
use Laravel\Passport\ClientRepository;
use Laravel\Passport\RefreshToken;
use Laravel\Passport\Token;

/**
 * Store an access token for the owner, with the refresh token issued beside it.
 *
 * @param  array<string, mixed>  $accessToken
 */
function storeOAuthTokens(User $owner, string $id, array $accessToken = []): void
{
    $client = app(ClientRepository::class)->createAuthorizationCodeGrantClient('AI app', ['https://app.example/callback'], confidential: false);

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
}

it('deletes only the tokens of a deleted account', function (): void {
    [$owner, $other] = User::factory()->count(2)->create();
    storeOAuthTokens($owner, 'deleted');
    storeOAuthTokens($other, 'kept');

    $owner->delete();

    expect(Token::query()->pluck('id')->all())->toBe(['kept'])
        ->and(RefreshToken::query()->pluck('id')->all())->toBe(['refresh-kept']);
});

it('keeps an idle connection when expired tokens are purged', function (): void {
    storeOAuthTokens(User::factory()->create(), 'idle', ['expires_at' => now()->subDays(20)]);

    $this->artisan('passport:purge')->assertSuccessful();

    expect(RefreshToken::query()->pluck('id')->all())->toBe(['refresh-idle']);
});
