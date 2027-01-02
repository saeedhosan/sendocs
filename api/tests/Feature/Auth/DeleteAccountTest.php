<?php

declare(strict_types=1);

use App\Auth\Jobs\RecordDeletedAccount;
use App\Auth\Notifications\AccountDeletedNotification;
use App\Auth\Notifications\ConfirmAccountDeletionNotification;
use App\Auth\Services\AccountTokenService;
use App\Billing\Plan;
use App\Models\AccountToken;
use App\Models\AuthIdentity;
use App\Models\DeletedAccount;
use App\Models\DocumentRequest;
use App\Models\Session;
use App\Models\User;
use Illuminate\Cache\RateLimiter;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Hash;
use Illuminate\Support\Facades\Notification;
use Illuminate\Support\Facades\Queue;
use Illuminate\Support\Facades\Storage;

dataset('deletion endpoints', [
    'asking for the link' => ['POST', '/api/v1/auth/account/deletion-link'],
    'deleting'            => ['DELETE', '/api/v1/auth/account'],
]);

beforeEach(function (): void {
    $this->withCredentials();

    $this->owner = User::factory()->create([
        'email'    => 'ada@example.com',
        'password' => Hash::make('analytical-engine'),
    ]);
});

/**
 * Delete the account as the owner holding $session, with a fresh token unless
 * one is given.
 */
function deleteAccount(Session $session, ?string $token = null)
{
    return test()->deleteJson('/api/v1/auth/account', [
        'token' => $token ?? app(AccountTokenService::class)->issue($session->user, AccountToken::PURPOSE_ACCOUNT_DELETION),
    ], ['X-CSRF-Token' => csrfFor($session)]);
}

function requestDeletionLink(Session $session, string $confirm = 'ada@example.com')
{
    return test()->postJson('/api/v1/auth/account/deletion-link', ['confirm' => $confirm], [
        'X-CSRF-Token' => csrfFor($session),
    ]);
}

/**
 * Ask for the link and return the raw token the email carries.
 */
function emailedDeletionToken(Session $session): string
{
    requestDeletionLink($session)->assertStatus(202);

    $url = '';
    Notification::assertSentOnDemand(
        ConfirmAccountDeletionNotification::class,
        function (ConfirmAccountDeletionNotification $sent, array $channels, object $to) use (&$url): bool {
            $url = $sent->toMail($to)->actionUrl;

            return $to->routes['mail'] === 'ada@example.com';
        },
    );

    expect($url)->toContain('/settings/delete?token=');

    return str($url)->after('token=')->toString();
}

it('deletes the account only when the emailed link is confirmed', function (?string $password): void {
    Notification::fake();
    $this->owner->forceFill(['password' => $password === null ? null : Hash::make($password)])->save();
    $session = issueSessionFor($this->owner);
    useDevice(queuedSessionToken());

    $token = emailedDeletionToken($session);
    expect($this->owner->fresh())->not->toBeNull();

    deleteAccount($session, $token)->assertNoContent();
    expect($this->owner->fresh())->toBeNull();
})->with(['with a password' => ['analytical-engine'], 'Google only' => [null]]);

it('deletes the account and everything hanging off it', function (): void {
    [$session] = signInAndKeepToken();

    // One row of each kind that cascades, so the delete is proven to cascade
    // rather than to leave rows pointing at nothing.
    AccountToken::query()->create([
        'user_id'    => $this->owner->getKey(),
        'purpose'    => AccountToken::PURPOSE_EMAIL_VERIFICATION,
        'token_hash' => hash('sha256', 'a-verification-token'),
        'expires_at' => now()->addHour(),
    ]);

    AuthIdentity::query()->create([
        'user_id'     => $this->owner->getKey(),
        'provider'    => AuthIdentity::PROVIDER_GOOGLE,
        'provider_id' => '1234567890',
    ]);

    deleteAccount($session)
        ->assertNoContent();

    expect(User::query()->count())->toBe(0)
        ->and(Session::query()->count())->toBe(0)
        ->and(AccountToken::query()->count())->toBe(0)
        ->and(AuthIdentity::query()->count())->toBe(0);

    $this->assertDatabaseHas('ai_deletion_outbox', ['scope' => 'owner', 'target_id' => $this->owner->getKey()]);
});

it('confirms the deletion to the address the account had', function (): void {
    Notification::fake();
    [$session] = signInAndKeepToken();

    deleteAccount($session, 'not-a-token')->assertStatus(410);
    Notification::assertNothingSent();

    deleteAccount($session)->assertNoContent();

    Notification::assertCount(1);
    Notification::assertSentOnDemand(
        AccountDeletedNotification::class,
        fn (AccountDeletedNotification $sent, array $channels, object $to): bool => $to->routes['mail'] === 'ada@example.com',
    );
});

it('queues owned file cleanup when deleting an account', function (): void {
    Storage::fake();
    [$session] = signInAndKeepToken();

    $request = DocumentRequest::create([
        'owner_id'   => $this->owner->getKey(),
        'title'      => 'Tax Documents',
        'token_hash' => hash('sha256', 'account-deletion-token'),
        'expires_at' => now()->addDays(14),
    ]);
    $item = $request->items()->create([
        'label'    => 'Tax return',
        'position' => 1,
    ]);
    Storage::put('account/file.pdf', 'pdf');
    $item->document()->create([
        'storage_key'   => 'account/file.pdf',
        'original_name' => 'file.pdf',
        'mime_type'     => 'application/pdf',
        'size_bytes'    => 3,
        'sha256'        => hash('sha256', 'pdf'),
        'uploaded_at'   => now(),
    ]);

    deleteAccount($session)
        ->assertNoContent();

    expect(DB::table('storage_deletion_outbox')->where('storage_key', 'account/file.pdf')->exists())->toBeTrue();

    test()->artisan('storage:cleanup')->assertExitCode(0);
    Storage::assertMissing('account/file.pdf');
});

it('expires the session cookie so the browser stops sending it', function (): void {
    [$session] = signInAndKeepToken();

    $response = deleteAccount($session);

    $response->assertNoContent();

    // Not decrypted: a forget cookie carries an empty value, and there is
    // nothing to decrypt.
    $cookie = $response->getCookie(sessionCookieName(), decrypt: false);

    expect($cookie)->not->toBeNull()
        ->and($cookie->getValue())->toBeNull()
        ->and($cookie->getPath())->toBe('/');
});

it('refuses an expired, used, replaced, or foreign link', function (Closure $token): void {
    [$session] = signInAndKeepToken();

    deleteAccount($session, $token($this->owner))
        ->assertStatus(410)
        ->assertJsonPath('error.code', 'invalid_token');

    expect($this->owner->fresh())->not->toBeNull();
})->with([
    'expired' => [function (User $owner): string {
        $token = app(AccountTokenService::class)->issue($owner, AccountToken::PURPOSE_ACCOUNT_DELETION);
        AccountToken::query()->update(['expires_at' => now()->subSecond()]);

        return $token;
    }],
    'used' => [function (User $owner): string {
        $token = app(AccountTokenService::class)->issue($owner, AccountToken::PURPOSE_ACCOUNT_DELETION);
        AccountToken::query()->update(['used_at' => now()]);

        return $token;
    }],
    'replaced' => [function (User $owner): string {
        $token = app(AccountTokenService::class)->issue($owner, AccountToken::PURPOSE_ACCOUNT_DELETION);
        app(AccountTokenService::class)->issue($owner, AccountToken::PURPOSE_ACCOUNT_DELETION);

        return $token;
    }],
    'another owner' => [fn (User $owner): string => app(AccountTokenService::class)
        ->issue(User::factory()->create(), AccountToken::PURPOSE_ACCOUNT_DELETION)],
    'another purpose' => [fn (User $owner): string => app(AccountTokenService::class)
        ->issue($owner, AccountToken::PURPOSE_PASSWORD_RESET)],
]);

it('sends no link unless the address matches the stored one', function (string $confirm): void {
    Notification::fake();
    [$session] = signInAndKeepToken();

    requestDeletionLink($session, $confirm)
        ->assertStatus(422)
        ->assertJsonPath('error.code', 'validation_failed')
        ->assertJsonStructure(['error' => ['details' => ['confirm']]]);

    Notification::assertNothingSent();
})->with(['grace@example.com', '  Ada@Example.COM ', 'not-an-email']);

it('allows five links an hour', function (): void {
    Notification::fake();
    [$session] = signInAndKeepToken();

    for ($attempt = 0; $attempt < 5; $attempt++) {
        requestDeletionLink($session)->assertStatus(202);
    }

    requestDeletionLink($session)->assertStatus(429);
});

it('needs a session', function (string $method, string $url): void {
    $this->json($method, $url)
        ->assertStatus(401)
        ->assertJsonPath('error.code', 'unauthenticated');
})->with('deletion endpoints');

it('needs a csrf token', function (string $method, string $url): void {
    signInAndKeepToken();

    $this->json($method, $url)
        ->assertStatus(403)
        ->assertJsonPath('error.code', 'csrf_failed');

    expect(User::query()->count())->toBe(1);
})->with('deletion endpoints');

it('never accepts the password in place of the link', function (): void {
    [$session] = signInAndKeepToken();

    $this->deleteJson('/api/v1/auth/account', [
        'password' => 'analytical-engine',
        'confirm'  => 'ada@example.com',
    ], ['X-CSRF-Token' => csrfFor($session)])
        ->assertStatus(422)
        ->assertJsonStructure(['error' => ['details' => ['token']]]);

    expect(User::query()->count())->toBe(1);
});

it('rate limits deletion to 120 a minute per owner', function (): void {
    // The definition is checked rather than a run of 120 deletions, which would
    // mean 120 tokens and then 120 cascades.
    $request = Request::create('/api/v1/auth/account', 'DELETE');
    $request->setUserResolver(fn (): User => $this->owner);

    $limit = app(RateLimiter::class)->limiter('auth.account.destroy')($request);

    expect($limit->maxAttempts)->toBe(120)
        ->and($limit->decaySeconds)->toBe(60)
        ->and($limit->key)->toBe($this->owner->getKey());
});

it('refuses to send a link for, or delete, an account with a paid subscription', function (array $attributes): void {
    Notification::fake();
    [$session] = signInAndKeepToken();

    subscribe($this->owner, Plan::Pro, $attributes);

    requestDeletionLink($session)
        ->assertStatus(409)
        ->assertJsonPath('error.code', 'paid_subscription_active');
    Notification::assertNothingSent();

    deleteAccount($session)
        ->assertStatus(409)
        ->assertJsonPath('error.code', 'paid_subscription_active');

    expect(User::query()->whereKey($this->owner->getKey())->exists())->toBeTrue()
        ->and(AccountToken::query()->sole()->used_at)->toBeNull();
})->with([
    'active'    => [[]],
    'past due'  => [['stripe_status' => 'past_due']],
    'canceling' => [['ends_at' => now()->addWeek()]],
]);

it('deletes an account whose paid subscription has ended', function (): void {
    [$session] = signInAndKeepToken();

    subscribe($this->owner, Plan::Pro, ['stripe_status' => 'canceled', 'ends_at' => now()->subDay()]);

    deleteAccount($session)->assertNoContent();

    expect(User::query()->whereKey($this->owner->getKey())->exists())->toBeFalse();
});

it('records the deleted account and continues its free count on a new sign-up', function (): void {
    $this->freezeSecond();
    [$session] = signInAndKeepToken();
    $this->owner->forceFill(['free_requests_used' => 4])->save();

    deleteAccount($session)->assertNoContent();

    expect(DeletedAccount::query()->sole()->toArray())->toEqual([
        'id'                 => $this->owner->getKey(),
        'name'               => $this->owner->name,
        'email'              => 'ada@example.com',
        'free_requests_used' => 4,
        'deleted_at'         => now()->toJSON(),
    ]);

    $this->postJson('/api/v1/auth/register', [
        'name'     => 'Ada',
        'email'    => 'ada@example.com',
        'password' => 'analytical-engine',
    ])->assertCreated();

    expect(User::query()->sole()->free_requests_used)->toBe(4);
});

it('queues no record when the deletion fails', function (): void {
    Queue::fake();
    [$session] = signInAndKeepToken();

    deleteAccount($session, 'not-a-token')->assertStatus(410);
    Queue::assertNotPushed(RecordDeletedAccount::class);

    User::deleted(static fn (): never => throw new RuntimeException('The deletion failed.'));
    deleteAccount($session)->assertStatus(500);

    expect($this->owner->fresh())->not->toBeNull();
    Queue::assertNotPushed(RecordDeletedAccount::class);
});

it('removes records after the retention period', function (): void {
    (new RecordDeletedAccount($this->owner->getKey(), 'Ada', 'ada@example.com', 4, now()))->handle();

    $this->travel(DeletedAccount::RETENTION_MONTHS)->months();
    $this->travel(-2)->days();
    $this->artisan('model:prune', ['--model' => [DeletedAccount::class]])->assertSuccessful();
    expect(DeletedAccount::query()->count())->toBe(1);

    $this->travel(3)->days();
    $this->artisan('model:prune', ['--model' => [DeletedAccount::class]])->assertSuccessful();
    expect(DeletedAccount::query()->count())->toBe(0);
});
