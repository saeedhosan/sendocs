<?php

declare(strict_types=1);

use App\Auth\Services\CsrfTokenService;
use App\Auth\Services\SessionService;
use App\Models\DocumentRequest;
use App\Models\RequestItem;
use App\Models\User;
use Illuminate\Database\Events\QueryExecuted;
use Illuminate\Support\Facades\DB;

function createRequestAsOwner(array $attributes = [], ?User $owner = null): array
{
    $owner ??= User::factory()->create();
    $session = app(SessionService::class)->issue($owner);
    test()->withCredentials();
    useDevice(queuedSessionToken());

    return [
        'response' => test()->postJson(
            '/api/v1/requests',
            array_replace([
                'title' => 'Tax Documents',
                'items' => [
                    ['label' => 'Passport'],
                    ['label' => 'Bank Statement'],
                ],
            ], $attributes),
            ['X-CSRF-Token' => app(CsrfTokenService::class)->derive($session->getKey())],
        ),
        'owner' => $owner,
    ];
}

test('creates a request with ordered items and returns the magic link once', function (): void {
    $result = createRequestAsOwner([
        'title' => '  Tax   Documents  ',
        'items' => [
            ['label' => '  Passport  '],
            ['label' => 'Bank   Statement'],
        ],
    ]);

    $response = $result['response'];

    $response->assertCreated()
        ->assertJsonPath('request.title', 'Tax Documents')
        ->assertJsonPath('request.status', 'waiting')
        ->assertJsonPath('request.uploaded', 0)
        ->assertJsonPath('request.total', 2)
        ->assertJsonPath('request.items.0.label', 'Passport')
        ->assertJsonPath('request.items.0.position', 1)
        ->assertJsonPath('request.items.1.label', 'Bank Statement')
        ->assertJsonPath('request.items.1.position', 2)
        ->assertJsonPath('request.items.0.state', 'waiting')
        ->assertJsonPath('request.items.0.document', null)
        ->assertJsonPath('link.expiresAt', $response->json('request.expiresAt'))
        ->assertJsonStructure([
            'request' => ['id', 'title', 'status', 'uploaded', 'total', 'createdAt', 'expiresAt', 'revokedAt', 'items'],
            'link'    => ['url', 'expiresAt'],
        ]);

    $token = basename((string) $response->json('link.url'));

    expect($token)
        ->toMatch('/^[A-Za-z0-9_-]{43}$/')
        ->and($response->json('link.url'))->toStartWith(rtrim((string) config('app.url'), '/').'/portal/');

    $request = DocumentRequest::query()->sole();
    expect($request->owner_id)->toBe($result['owner']->getKey())
        ->and($request->token_hash)->toBe(hash('sha256', $token))
        ->and($request->token_hash)->not->toBe($token)
        ->and($request->items()->count())->toBe(2)
        ->and($result['owner']->fresh()->remaining_request_quota)->toBe(9);
});

test('requires an authenticated owner and csrf token', function (): void {
    test()->postJson('/api/v1/requests', [
        'title' => 'Tax Documents',
        'items' => [['label' => 'Passport']],
    ])->assertStatus(401)->assertJsonPath('error.code', 'unauthenticated');

    $owner   = User::factory()->create();
    $session = app(SessionService::class)->issue($owner);
    test()->withCredentials();
    useDevice(queuedSessionToken());

    test()->postJson('/api/v1/requests', [
        'title' => 'Tax Documents',
        'items' => [['label' => 'Passport']],
    ])->assertStatus(403)->assertJsonPath('error.code', 'csrf_failed');
});

test('rejects invalid titles and item counts', function (): void {
    foreach (['', '   ', str_repeat('a', 201)] as $title) {
        createRequestAsOwner(['title' => $title])['response']->assertStatus(422);
    }

    foreach ([[], array_fill(0, 6, ['label' => 'Item'])] as $items) {
        createRequestAsOwner(['items' => $items])['response']->assertStatus(422);
    }

    createRequestAsOwner(['title' => str_repeat('a', 200), 'items' => [['label' => 'Item']]])['response']->assertCreated();
});

test('accepts one and five items and preserves submitted order', function (): void {
    createRequestAsOwner(['items' => [['label' => 'Only item']]])['response']->assertCreated();

    $items  = array_map(fn (int $number): array => ['label' => "Item {$number}"], range(1, 5));
    $result = createRequestAsOwner(['items' => $items]);

    $result['response']->assertCreated();

    $requestId = $result['response']->json('request.id');

    expect(RequestItem::query()->where('request_id', $requestId)->orderBy('position')->pluck('position')->all())
        ->toBe(range(1, 5))
        ->and(RequestItem::query()->where('request_id', $requestId)->orderBy('position')->pluck('label')->all())
        ->toBe(array_column($items, 'label'));
});

test('allows duplicate labels', function (): void {
    $result = createRequestAsOwner([
        'items' => [
            ['label' => 'Document'],
            ['label' => 'Document'],
        ],
    ]);

    $result['response']->assertCreated();

    $requestId = $result['response']->json('request.id');

    expect(RequestItem::query()->where('request_id', $requestId)->pluck('label')->all())
        ->toBe(['Document', 'Document']);
});

test('rolls back the request and items when an item insert fails', function (): void {
    RequestItem::creating(static function (): void {
        throw new RuntimeException('item insert failed');
    });

    $result = createRequestAsOwner();
    $result['response']->assertStatus(500);

    expect(DocumentRequest::query()->count())->toBe(0)
        ->and(RequestItem::query()->count())->toBe(0)
        ->and($result['owner']->fresh()->remaining_request_quota)->toBe(10);
});

test('limits Free owners to five active requests and frees slots for revoked or expired requests', function (): void {
    $owner      = User::factory()->create();
    $requestIds = [];

    foreach (range(1, 5) as $number) {
        $response = createRequestAsOwner(['title' => "Request {$number}"], $owner)['response'];
        $response->assertCreated();
        $requestIds[] = $response->json('request.id');
    }

    createRequestAsOwner(['title' => 'Request 6'], $owner)['response']
        ->assertStatus(409)
        ->assertJsonPath('error.code', 'active_request_limit_reached');

    DocumentRequest::query()->whereKey($requestIds[0])->update(['expires_at' => now()->subMinute()]);
    createRequestAsOwner(['title' => 'Replacement 1'], $owner)['response']->assertCreated();

    DocumentRequest::query()->whereKey($requestIds[1])->update(['revoked_at' => now()]);
    createRequestAsOwner(['title' => 'Replacement 2'], $owner)['response']->assertCreated();
});

test('enforces ten lifetime creations after requests are deleted, revoked, or expired', function (): void {
    $owner = User::factory()->create();

    foreach (range(1, 10) as $number) {
        $response = createRequestAsOwner(['title' => "Request {$number}"], $owner)['response'];
        $response->assertCreated();
        $requestId = $response->json('request.id');

        if ($number % 3 === 0) {
            DocumentRequest::query()->whereKey($requestId)->delete();
        } elseif ($number % 3 === 1) {
            DocumentRequest::query()->whereKey($requestId)->update(['revoked_at' => now()]);
        } else {
            DocumentRequest::query()->whereKey($requestId)->update(['expires_at' => now()->subMinute()]);
        }
    }

    createRequestAsOwner(['title' => 'Request 11'], $owner)['response']
        ->assertStatus(409)
        ->assertJsonPath('error.code', 'request_creation_quota_exhausted');

    expect($owner->fresh()->remaining_request_quota)->toBe(0);
});

test('Pro and Max owners bypass Free request limits', function (): void {
    foreach ([User::PLAN_PRO, User::PLAN_MAX] as $plan) {
        $owner = User::factory()->create();
        $owner->forceFill(['plan' => $plan])->save();

        foreach (range(1, 11) as $number) {
            $response = createRequestAsOwner(['title' => "Request {$number}"], $owner)['response'];
            $response->assertCreated();
        }

        expect($owner->fresh()->remaining_request_quota)->toBe(10);
    }
});

test('uses an owner row lock to serialize concurrent request creation', function (): void {
    if (DB::connection()->getDriverName() !== 'pgsql') {
        $this->markTestSkipped('PostgreSQL row locks are required.');
    }

    $queries = [];

    DB::listen(static function (QueryExecuted $query) use (&$queries): void {
        $queries[] = strtolower($query->sql);
    });

    createRequestAsOwner()['response']->assertCreated();

    expect(collect($queries)->contains(
        static fn (string $sql): bool => str_contains($sql, 'for update'),
    ))->toBeTrue();
});

test('rate limits request creation to 120 attempts per minute per owner', function (): void {
    $owner = User::factory()->create();
    $owner->forceFill(['plan' => User::PLAN_MAX])->save();
    $session = app(SessionService::class)->issue($owner);
    test()->withCredentials();
    useDevice(queuedSessionToken());
    $csrf = app(CsrfTokenService::class)->derive($session->getKey());

    foreach (range(1, 120) as $number) {
        test()->postJson('/api/v1/requests', [
            'title' => "Request {$number}",
            'items' => [['label' => 'Passport']],
        ], ['X-CSRF-Token' => $csrf])->assertCreated();
    }

    test()->postJson('/api/v1/requests', [
        'title' => 'Request 121',
        'items' => [['label' => 'Passport']],
    ], ['X-CSRF-Token' => $csrf])->assertStatus(429)->assertJsonPath('error.code', 'rate_limited');
});
