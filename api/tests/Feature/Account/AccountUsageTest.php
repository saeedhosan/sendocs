<?php

declare(strict_types=1);

use App\Auth\Services\SessionService;
use App\Billing\SubscriptionStatus;
use App\Models\Document;
use App\Models\DocumentRequest;
use App\Models\User;
use Illuminate\Support\Carbon;
use Illuminate\Testing\TestResponse;

function getUsageAs(User $owner): TestResponse
{
    app(SessionService::class)->issue($owner);
    test()->withCredentials();
    useDevice(queuedSessionToken());

    return test()->getJson('/api/v1/account/usage');
}

function seedUsageDocument(User $owner, int $sizeBytes): void
{
    $request = DocumentRequest::create([
        'owner_id'   => $owner->getKey(),
        'title'      => 'Existing',
        'token_hash' => hash('sha256', random_bytes(32)),
        'expires_at' => now()->addDays(14),
    ]);

    $item = $request->items()->create(['label' => 'Passport', 'position' => 1]);

    Document::create([
        'request_item_id' => $item->getKey(),
        'storage_key'     => $request->getKey().'/'.bin2hex(random_bytes(16)),
        'original_name'   => 'passport.pdf',
        'mime_type'       => 'application/pdf',
        'size_bytes'      => $sizeBytes,
        'sha256'          => hash('sha256', random_bytes(8)),
        'uploaded_at'     => now(),
    ]);
}

test('requires an authenticated owner', function (): void {
    test()->getJson('/api/v1/account/usage')
        ->assertStatus(401)
        ->assertJsonPath('error.code', 'unauthenticated');
});

test('returns Free usage and limits for the signed-in owner only', function (): void {
    $owner = User::factory()->create();
    $owner->forceFill(['free_requests_used' => 2])->save();
    seedUsageDocument($owner, 1_000);

    $other = User::factory()->create();
    $other->forceFill(['free_requests_used' => 4])->save();
    seedUsageDocument($other, 9_999);

    getUsageAs($owner)
        ->assertOk()
        ->assertExactJson([
            'plan'                 => 'free',
            'requests'             => ['used' => 2, 'limit' => 5, 'remaining' => 3, 'resetsAt' => null],
            'storage'              => ['usedBytes' => 1_000, 'limitBytes' => 250 * 1024 * 1024],
            'itemsPerRequestLimit' => 5,
            'maxFileSizeBytes'     => 10 * 1024 * 1024,
        ]);
});

test('returns paid usage with the renewal date', function (): void {
    $owner = User::factory()->create();
    $owner->forceFill(['plan' => User::PLAN_PRO, 'free_requests_used' => 5])->save();
    $owner->subscription->forceFill([
        'status'             => SubscriptionStatus::Active,
        'requests_used'      => 7,
        'current_period_end' => Carbon::parse('2027-01-10T00:00:00Z'),
    ])->save();

    getUsageAs($owner)
        ->assertOk()
        ->assertJsonPath('plan', 'pro')
        ->assertJsonPath('requests.used', 7)
        ->assertJsonPath('requests.limit', 25)
        ->assertJsonPath('requests.remaining', 18)
        ->assertJsonPath('requests.resetsAt', '2027-01-10T00:00:00+00:00')
        ->assertJsonPath('storage.limitBytes', 10 * 1024 * 1024 * 1024)
        ->assertJsonPath('itemsPerRequestLimit', 10)
        ->assertJsonPath('maxFileSizeBytes', 25 * 1024 * 1024);
});

test('reports Free entitlements while a paid subscription is disputed', function (): void {
    $owner = User::factory()->create();
    $owner->forceFill(['plan' => User::PLAN_MAX])->save();
    $owner->subscription->forceFill(['status' => SubscriptionStatus::Disputed])->save();

    getUsageAs($owner)
        ->assertOk()
        ->assertJsonPath('plan', 'free')
        ->assertJsonPath('requests.limit', 5)
        ->assertJsonPath('itemsPerRequestLimit', 5);
});

test('creates one subscription record for every new user', function (): void {
    $owner = User::factory()->create();

    expect($owner->subscription()->count())->toBe(1)
        ->and($owner->subscription->status)->toBe(SubscriptionStatus::Free);
});
