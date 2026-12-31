<?php

declare(strict_types=1);

use App\Auth\Services\CsrfTokenService;
use App\Auth\Services\SessionService;
use App\Billing\Plan;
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

test('builds the magic link on the web app URL, not the API URL', function (): void {
    config(['app.url' => 'https://api.example.test', 'app.web_url' => 'https://example.test']);

    $response = createRequestAsOwner()['response'];

    $response->assertCreated();

    expect($response->json('link.url'))->toStartWith('https://example.test/portal/');
});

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
        ->and($response->json('link.url'))->toStartWith(config('app.web_url').'/portal/');

    $request = DocumentRequest::query()->sole();
    expect($request->owner_id)->toBe($result['owner']->getKey())
        ->and($request->token_hash)->toBe(hash('sha256', $token))
        ->and($request->token_hash)->not->toBe($token)
        ->and($request->items()->count())->toBe(2)
        ->and($result['owner']->fresh()->free_requests_used)->toBe(1);
});

test('the link expires after the chosen number of days, or 3 by default', function (array $input, int $days): void {
    $this->freezeSecond();

    createRequestAsOwner($input)['response']
        ->assertCreated()
        ->assertJsonPath('link.expiresAt', now()->addDays($days)->toIso8601String());
})->with([
    'default'  => [[], 3],
    'shortest' => [['expiresInDays' => 1], 1],
    'longest'  => [['expiresInDays' => 15], 15],
]);

test('refuses an expiry outside the allowed range', function (mixed $days): void {
    createRequestAsOwner(['expiresInDays' => $days])['response']
        ->assertStatus(422)
        ->assertJsonPath('error.code', 'validation_failed');

    expect(DocumentRequest::query()->count())->toBe(0);
})->with([0, 16, 1.5, 'soon', null]);

test('the client can use the link until the chosen expiry, and not after', function (): void {
    $this->freezeSecond();
    $response = createRequestAsOwner(['expiresInDays' => 7])['response'];
    $portal   = '/api/v1/portal/'.basename((string) $response->json('link.url'));

    $this->travel(7 * 86400 - 1)->seconds();
    $this->getJson($portal)->assertOk();

    $this->travel(2)->seconds();
    $this->getJson($portal)->assertStatus(410)->assertJsonPath('error.code', 'invalid_link');
    $this->postJson($portal.'/items/'.$response->json('request.items.0.id').'/file')
        ->assertStatus(410)
        ->assertJsonPath('error.code', 'invalid_link');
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
        ->and($result['owner']->fresh()->free_requests_used)->toBe(0);
});

test('enforces five lifetime Free creations after requests are deleted, revoked, or expired', function (): void {
    $owner = User::factory()->create();

    foreach (range(1, 5) as $number) {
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

    createRequestAsOwner(['title' => 'Request 6'], $owner)['response']
        ->assertStatus(409)
        ->assertJsonPath('error.code', 'request_creation_quota_exhausted');

    expect($owner->fresh()->free_requests_used)->toBe(5)
        ->and(DocumentRequest::query()->count())->toBe(4);
});

test('Free owners have no separate active request cap', function (): void {
    $owner = User::factory()->create();

    foreach (range(1, 5) as $number) {
        createRequestAsOwner(['title' => "Request {$number}"], $owner)['response']->assertCreated();
    }

    expect(DocumentRequest::query()->where('owner_id', $owner->getKey())->count())->toBe(5);
});

test('Pro and Max owners spend their billing-period quota, not the Free counter', function (): void {
    foreach (['pro' => 25, 'max' => 100] as $plan => $limit) {
        $owner        = User::factory()->create();
        $subscription = subscribe($owner, Plan::from($plan), ['requests_used' => $limit - 1]);

        createRequestAsOwner(['title' => 'Last one'], $owner)['response']->assertCreated();
        createRequestAsOwner(['title' => 'Over'], $owner)['response']
            ->assertStatus(409)
            ->assertJsonPath('error.code', 'request_creation_quota_exhausted');

        expect($subscription->fresh()->requests_used)->toBe($limit)
            ->and($owner->fresh()->free_requests_used)->toBe(0);
    }
});

test('limits items per request by plan', function (): void {
    foreach (['free' => 5, 'pro' => 10, 'max' => 20] as $plan => $limit) {
        $owner = User::factory()->create();

        if (Plan::from($plan)->isPaid()) {
            subscribe($owner, Plan::from($plan));
        }

        createRequestAsOwner(['items' => array_fill(0, $limit + 1, ['label' => 'Item'])], $owner)['response']
            ->assertStatus(422);
        $response = createRequestAsOwner(['items' => array_fill(0, $limit, ['label' => 'Item'])], $owner)['response']
            ->assertCreated();

        expect(RequestItem::query()->where('request_id', $response->json('request.id'))->max('position'))->toBe($limit);
    }
});

test('locks the owner row while creating a request', function (): void {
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
    subscribe($owner, Plan::Max);
    $session = app(SessionService::class)->issue($owner);
    test()->withCredentials();
    useDevice(queuedSessionToken());
    $csrf = app(CsrfTokenService::class)->derive($session->getKey());

    // Max allows 100 creations, so later attempts are refused with 409; every
    // attempt still counts against the rate limit.
    foreach (range(1, 120) as $number) {
        $status = test()->postJson('/api/v1/requests', [
            'title' => "Request {$number}",
            'items' => [['label' => 'Passport']],
        ], ['X-CSRF-Token' => $csrf])->status();

        expect($status)->toBe($number <= 100 ? 201 : 409);
    }

    test()->postJson('/api/v1/requests', [
        'title' => 'Request 121',
        'items' => [['label' => 'Passport']],
    ], ['X-CSRF-Token' => $csrf])->assertStatus(429)->assertJsonPath('error.code', 'rate_limited');
});
