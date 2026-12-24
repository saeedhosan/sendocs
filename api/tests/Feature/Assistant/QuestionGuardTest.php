<?php

declare(strict_types=1);

use App\Assistant\Middleware\EnsureQuestionAllowed;
use App\Assistant\Services\AiServiceClient;
use App\Auth\Middleware\VerifyCsrfToken;
use App\Billing\Plan;
use App\Models\DocumentRequest;
use App\Models\User;
use Illuminate\Http\Request;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Facades\Route;
use Illuminate\Support\Str;
use Illuminate\Testing\TestResponse;

beforeEach(function (): void {
    config([
        'services.ai.url'   => 'http://ai:3001',
        'services.ai.token' => 'test-service-token',
    ]);

    Http::fake(['*' => Http::response('', 200, ['Content-Type' => 'text/event-stream'])]);

    Route::middleware([
        'auth:owner',
        VerifyCsrfToken::class,
        'throttle:assistant.questions',
        EnsureQuestionAllowed::class,
    ])->post('/api/test/assistant/{requestId}', function (Request $request) {
        /** @var DocumentRequest $documentRequest */
        $documentRequest = $request->attributes->get('assistant_request');

        /** @var User $owner */
        $owner = $request->user();

        app(AiServiceClient::class)->answer([
            'requestId'   => $documentRequest->getKey(),
            'ownerId'     => $owner->getKey(),
            'documentIds' => [],
            'question'    => 'guard test',
        ]);

        return response()->json([
            'allowed'   => true,
            'requestId' => $documentRequest->getKey(),
        ]);
    });
});

function addGuardDocument(DocumentRequest $request, string $status): void
{
    $item = $request->items()->create([
        'label'    => 'Identity document',
        'position' => $request->items()->count() + 1,
    ]);
    $document = $item->document()->create([
        'storage_key'   => 'private/'.Str::random(40),
        'original_name' => 'identity.pdf',
        'mime_type'     => 'application/pdf',
        'size_bytes'    => 1024,
        'sha256'        => hash('sha256', Str::random(32)),
        'uploaded_at'   => now(),
    ]);

    DB::table('document_ingestions')->insert([
        'document_id' => $document->getKey(),
        'status'      => $status,
        'attempts'    => 0,
        'generation'  => 1,
        'updated_at'  => now(),
    ]);
}

function makeGuardRequest(User $owner, string $status = 'ready'): DocumentRequest
{
    $request = DocumentRequest::query()->create([
        'owner_id'   => $owner->getKey(),
        'title'      => 'AI guard test',
        'token_hash' => hash('sha256', Str::random(64)),
        'expires_at' => now()->addDays(14),
    ]);

    addGuardDocument($request, $status);

    return $request;
}

function addCompletedQuestions(User $owner, ?string $requestId, int $count, Carbon $createdAt): void
{
    foreach (range(1, $count) as $number) {
        DB::table('assistant_questions')->insert([
            'id'         => (string) Str::uuid(),
            'owner_id'   => $owner->getKey(),
            'request_id' => $requestId,
            'created_at' => $createdAt,
        ]);
    }
}

function postAsAssistantOwner(User $owner, string $requestId): TestResponse
{
    $session = issueSessionFor($owner);
    test()->withCredentials();
    useDevice(queuedSessionToken());

    return test()->postJson(
        "/api/test/assistant/{$requestId}",
        [],
        ['X-CSRF-Token' => csrfFor($session)],
    );
}

test('requires a valid owner session before running assistant guards', function (): void {
    $owner   = User::factory()->create();
    $request = makeGuardRequest($owner);

    test()->postJson("/api/test/assistant/{$request->getKey()}")
        ->assertUnauthorized()
        ->assertJsonPath('error.code', 'unauthenticated');
});

test('requires the session-bound csrf token before running assistant guards', function (): void {
    $owner   = User::factory()->create();
    $request = makeGuardRequest($owner);
    $session = issueSessionFor($owner);
    test()->withCredentials();
    useDevice(queuedSessionToken());

    test()->postJson("/api/test/assistant/{$request->getKey()}")
        ->assertForbidden()
        ->assertJsonPath('error.code', 'csrf_failed');

    test()->postJson(
        "/api/test/assistant/{$request->getKey()}",
        [],
        ['X-CSRF-Token' => str_repeat('f', 64)],
    )->assertForbidden()->assertJsonPath('error.code', 'csrf_failed');

    expect($session->exists)->toBeTrue();
});

test('rejects an expired owner session before running assistant guards', function (): void {
    $owner   = User::factory()->create();
    $request = makeGuardRequest($owner);
    $session = issueSessionFor($owner);
    $token   = queuedSessionToken();
    test()->withCredentials();

    $session->forceFill(['expires_at' => now()->subSecond()])->save();
    useDevice($token);

    test()->postJson(
        "/api/test/assistant/{$request->getKey()}",
        [],
        ['X-CSRF-Token' => csrfFor($session)],
    )->assertUnauthorized()->assertJsonPath('error.code', 'unauthenticated');
});

test('returns the same not-found response for unknown and another owners request', function (): void {
    $owner          = User::factory()->create();
    $otherOwner     = User::factory()->create();
    $privateRequest = makeGuardRequest($otherOwner);
    $unknownId      = (string) Str::uuid();

    $foreign = postAsAssistantOwner($owner, $privateRequest->getKey())
        ->assertNotFound()
        ->assertExactJson(['error' => ['code' => 'not_found', 'message' => 'Not found.']]);

    $unknown = postAsAssistantOwner($owner, $unknownId)
        ->assertNotFound()
        ->assertExactJson(['error' => ['code' => 'not_found', 'message' => 'Not found.']]);

    expect($foreign->content())->toBe($unknown->content());

    Http::assertNothingSent();
});

test('requires at least one ready document and rejects processing-only requests', function (): void {
    $owner   = User::factory()->create();
    $request = makeGuardRequest($owner, 'processing');

    postAsAssistantOwner($owner, $request->getKey())
        ->assertStatus(409)
        ->assertJsonPath('error.code', 'qa_not_ready');

    Http::assertNothingSent();
});

test('allows a request when at least one of its documents is ready', function (): void {
    $owner   = User::factory()->create();
    $request = makeGuardRequest($owner, 'failed');
    addGuardDocument($request, 'ready');

    postAsAssistantOwner($owner, $request->getKey())
        ->assertOk()
        ->assertJsonPath('allowed', true)
        ->assertJsonPath('requestId', $request->getKey());
});

test('counts only completed questions in the current UTC calendar month for Free', function (): void {
    $this->travelTo(Carbon::parse('2026-12-22 12:00:00', 'UTC'));

    $owner   = User::factory()->create();
    $request = makeGuardRequest($owner);

    addCompletedQuestions($owner, $request->getKey(), 9, Carbon::parse('2026-12-01 00:00:00', 'UTC'));
    addCompletedQuestions($owner, $request->getKey(), 1, Carbon::parse('2026-11-30 23:59:59', 'UTC'));

    postAsAssistantOwner($owner, $request->getKey())->assertOk();

    addCompletedQuestions($owner, $request->getKey(), 1, Carbon::parse('2026-12-22 11:00:00', 'UTC'));

    postAsAssistantOwner($owner, $request->getKey())
        ->assertStatus(409)
        ->assertJsonPath('error.code', 'question_quota_exhausted');

    Http::assertSentCount(1);
});

test('skips the question quota only in the local sandbox', function (string $environment, bool $sandbox, int $status): void {
    $owner   = User::factory()->create();
    $request = makeGuardRequest($owner);
    addCompletedQuestions($owner, $request->getKey(), 10, now());

    app()->instance('env', $environment);
    config(['services.ai.sandbox' => $sandbox]);

    postAsAssistantOwner($owner, $request->getKey())->assertStatus($status);
})->with([
    'local with sandbox'      => ['local', true, 200],
    'local without sandbox'   => ['local', false, 409],
    'production with sandbox' => ['production', true, 409],
    'staging with sandbox'    => ['staging', true, 409],
]);

test('uses the paid subscription period for Pro and Max question quotas', function (Plan $plan, int $quota): void {
    $this->travelTo(Carbon::parse('2026-12-22 12:00:00', 'UTC'));

    $owner       = User::factory()->create();
    $periodStart = now()->subDays(10);

    subscribe($owner, $plan, [
        'current_period_start' => $periodStart,
        'current_period_end'   => now()->addDays(20),
    ]);

    $request = makeGuardRequest($owner);

    addCompletedQuestions($owner, $request->getKey(), $quota - 1, $periodStart);
    addCompletedQuestions($owner, $request->getKey(), 1, $periodStart->copy()->subSecond());

    postAsAssistantOwner($owner, $request->getKey())->assertOk();

    addCompletedQuestions($owner, $request->getKey(), 1, now());

    postAsAssistantOwner($owner, $request->getKey())
        ->assertStatus(409)
        ->assertJsonPath('error.code', 'question_quota_exhausted');

    Http::assertSentCount(1);
})->with([
    'Pro' => [Plan::Pro, 300],
    'Max' => [Plan::Max, 600],
]);

test('rate limits questions to ten per minute per owner', function (): void {
    $owner   = User::factory()->create();
    $request = makeGuardRequest($owner);
    $session = issueSessionFor($owner);
    $csrf    = csrfFor($session);
    $token   = queuedSessionToken();
    test()->withCredentials();

    for ($number = 1; $number <= 10; $number++) {
        useDevice($token);

        test()->postJson(
            "/api/test/assistant/{$request->getKey()}",
            [],
            ['X-CSRF-Token' => $csrf],
        )->assertOk();
    }

    $otherOwner   = User::factory()->create();
    $otherRequest = makeGuardRequest($otherOwner);
    $otherSession = issueSessionFor($otherOwner);
    $otherToken   = queuedSessionToken();
    useDevice($otherToken);

    test()->postJson(
        "/api/test/assistant/{$otherRequest->getKey()}",
        [],
        ['X-CSRF-Token' => csrfFor($otherSession)],
    )->assertOk();

    useDevice($token);

    test()->postJson(
        "/api/test/assistant/{$request->getKey()}",
        [],
        ['X-CSRF-Token' => $csrf],
    )->assertStatus(429)->assertJsonPath('error.code', 'rate_limited');

    Http::assertSentCount(11);
});

test('plan question quotas match the subscription contract', function (): void {
    expect(Plan::Free->assistantQuestionQuota())->toBe(10)
        ->and(Plan::Pro->assistantQuestionQuota())->toBe(300)
        ->and(Plan::Max->assistantQuestionQuota())->toBe(600);
});

test('does not allow an uploaded document into AI search until explicitly enabled', function (): void {
    $owner   = User::factory()->create();
    $request = DocumentRequest::query()->create([
        'owner_id'   => $owner->getKey(),
        'title'      => 'Not opted in',
        'token_hash' => hash('sha256', Str::random(64)),
        'expires_at' => now()->addDays(14),
    ]);
    $item = $request->items()->create(['label' => 'Private file', 'position' => 1]);
    $item->document()->create([
        'storage_key'   => 'private/not-enabled.pdf',
        'original_name' => 'not-enabled.pdf',
        'mime_type'     => 'application/pdf',
        'size_bytes'    => 1024,
        'sha256'        => hash('sha256', 'not-enabled'),
        'uploaded_at'   => now(),
    ]);

    postAsAssistantOwner($owner, $request->getKey())
        ->assertStatus(409)
        ->assertJsonPath('error.code', 'qa_not_ready');

    Http::assertNothingSent();
});
