<?php

declare(strict_types=1);

use App\Models\User;
use Laravel\Passport\RefreshToken;
use Laravel\Passport\Token;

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
