<?php

declare(strict_types=1);

use App\Assistant\Services\QuestionQuota;
use App\Exceptions\ApiException;
use App\Models\DocumentRequest;
use App\Models\User;
use GuzzleHttp\Psr7\FnStream;
use GuzzleHttp\Psr7\Utils;
use Illuminate\Support\Facades\Artisan;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Str;
use Illuminate\Testing\TestResponse;
use Psr\Http\Message\StreamInterface;

const QUOTA_TEST_DONE = "event: done\ndata: {\"found\":false,\"citations\":[]}\n\n";

function makeQuotaRequest(User $owner): DocumentRequest
{
    $request = DocumentRequest::query()->create([
        'owner_id'   => $owner->getKey(),
        'title'      => 'Question quota',
        'token_hash' => hash('sha256', Str::random(64)),
        'expires_at' => now()->addDays(14),
    ]);
    $document = $request->items()->create(['label' => 'Invoice', 'position' => 1])->document()->create([
        'storage_key'   => 'private/'.Str::random(40),
        'original_name' => 'invoice.pdf',
        'mime_type'     => 'application/pdf',
        'size_bytes'    => 1024,
        'sha256'        => hash('sha256', Str::random(32)),
        'uploaded_at'   => now(),
    ]);

    DB::table('document_ingestions')->insert([
        'document_id' => $document->getKey(),
        'status'      => 'ready',
        'attempts'    => 1,
        'generation'  => 1,
        'updated_at'  => now(),
    ]);

    return $request;
}

function completeQuotaQuestions(User $owner, int $count): void
{
    for ($number = 0; $number < $count; $number++) {
        DB::table('assistant_questions')->insert([
            'id'         => (string) Str::uuid(),
            'owner_id'   => $owner->getKey(),
            'created_at' => now(),
        ]);
    }
}

function askQuotaQuestion(User $owner, DocumentRequest $request, ?string $key = null): TestResponse
{
    $session = issueSessionFor($owner);
    $token   = queuedSessionToken();
    test()->withCredentials();
    useDevice($token);

    return test()->postJson(
        "/api/v1/requests/{$request->getKey()}/questions",
        ['question' => 'What is the invoice total?'],
        ['X-CSRF-Token' => csrfFor($session), ...($key === null ? [] : ['Idempotency-Key' => $key])],
    );
}

function fakeQuotaAnswer(string|StreamInterface $body = QUOTA_TEST_DONE): void
{
    Http::fake(['*' => static fn () => Http::response($body, 200, ['Content-Type' => 'text/event-stream'])]);
}

beforeEach(function (): void {
    config([
        'services.ai.url'   => 'http://ai:3001',
        'services.ai.token' => 'test-service-token',
    ]);
});

test('an answer in progress holds the last question of the quota', function (): void {
    fakeQuotaAnswer();
    $owner   = User::factory()->create();
    $request = makeQuotaRequest($owner);
    completeQuotaQuestions($owner, 9);

    $open = askQuotaQuestion($owner, $request)->assertOk();

    askQuotaQuestion($owner, $request)
        ->assertStatus(409)
        ->assertJsonPath('error.code', 'question_quota_exhausted');

    $open->streamedContent();

    expect(DB::table('assistant_questions')->whereNull('reserved_until')->count())->toBe(10);
    Http::assertSentCount(1);
});

test('a question that fails gives its place back', function (Closure $fake): void {
    $fake();
    $owner   = User::factory()->create();
    $request = makeQuotaRequest($owner);
    completeQuotaQuestions($owner, 9);
    $key = (string) Str::uuid();

    $response = askQuotaQuestion($owner, $request, $key);

    if ($response->isOk()) {
        $response->streamedContent();
    } else {
        $response->assertStatus(503)->assertJsonPath('error.code', 'ai_unavailable');
    }

    expect(DB::table('assistant_questions')->count())->toBe(9);

    // The same key can be tried again.
    askQuotaQuestion($owner, $request, $key)->assertStatus($response->getStatusCode());
})->with([
    'before the stream' => [fn () => Http::fake(['*' => Http::response(status: 503)])],
    'during the stream' => [fn () => fakeQuotaAnswer("event: token\ndata: {\"text\":\"Part\"}\n\n")],
]);

test('an abandoned question stops holding its place when its lease ends', function (): void {
    fakeQuotaAnswer();
    $this->freezeSecond();
    $owner   = User::factory()->create();
    $request = makeQuotaRequest($owner);
    completeQuotaQuestions($owner, 9);
    app(QuestionQuota::class)->reserve($owner, $request->getKey());

    $this->travel(QuestionQuota::LEASE_SECONDS - 1)->seconds();
    askQuotaQuestion($owner, $request)->assertStatus(409);

    $this->travel(1)->seconds();
    askQuotaQuestion($owner, $request)->assertOk()->streamedContent();

    expect(DB::table('assistant_questions')->count())->toBe(10);
});

test('a long answer keeps its place by renewing its lease', function (): void {
    $this->freezeSecond();
    $owner       = User::factory()->create();
    $request     = makeQuotaRequest($owner);
    $quota       = app(QuestionQuota::class);
    $reservation = $quota->reserve($owner, $request->getKey());
    completeQuotaQuestions($owner, 9);

    foreach (range(1, 5) as $read) {
        $this->travel(60)->seconds();
        $reservation->renew();
    }

    expect(fn () => $quota->reserve($owner, $request->getKey()))->toThrow(ApiException::class);

    $reservation->complete();
    $reservation->release();

    expect(DB::table('assistant_questions')->count())->toBe(10);
});

test('stops an answer whose reservation cannot be renewed', function (Closure $break): void {
    $this->freezeSecond();
    $owner   = User::factory()->create();
    $request = makeQuotaRequest($owner);
    $body    = Utils::streamFor("event: token\ndata: {\"text\":\"Late\"}\n\n".QUOTA_TEST_DONE);
    fakeQuotaAnswer(FnStream::decorate($body, ['read' => function (int $length) use ($body, $break): string {
        $this->travel(QuestionQuota::LEASE_SECONDS)->seconds();
        $break();

        return $body->read($length);
    }]));

    expect(askQuotaQuestion($owner, $request)->assertOk()->streamedContent())
        ->toContain('"code":"ai_unavailable"')
        ->not->toContain('Late')
        ->not->toContain('event: done')
        ->and(DB::table('assistant_questions')->count())->toBe(0);
})->with([
    'its place was taken' => [fn () => DB::table('assistant_questions')->delete()],
    'the write fails'     => [function (): void {
        $failed = false;
        DB::beforeExecuting(function (string $query) use (&$failed): void {
            if (! $failed && str_starts_with($query, 'update "assistant_questions"')) {
                $failed = true;

                throw new RuntimeException('Database unavailable.');
            }
        });
    }],
]);

test('refuses a key that is in progress or completed, for its owner only', function (): void {
    fakeQuotaAnswer();
    $owner   = User::factory()->create();
    $request = makeQuotaRequest($owner);
    $key     = (string) Str::uuid();

    $open = askQuotaQuestion($owner, $request, $key)->assertOk();
    askQuotaQuestion($owner, $request, Str::upper($key))->assertStatus(409)->assertJsonPath('error.code', 'question_already_sent');

    $open->streamedContent();
    askQuotaQuestion($owner, $request, $key)->assertStatus(409)->assertJsonPath('error.code', 'question_already_sent');

    $other = User::factory()->create();
    askQuotaQuestion($other, makeQuotaRequest($other), $key)->assertOk();

    Http::assertSentCount(2);
});

test('rejects a key that is not a uuid before reserving', function (): void {
    Http::fake();
    $owner = User::factory()->create();

    askQuotaQuestion($owner, makeQuotaRequest($owner), 'not-a-uuid')
        ->assertStatus(422)
        ->assertJsonPath('error.code', 'validation_failed');

    expect(DB::table('assistant_questions')->count())->toBe(0);
    Http::assertNothingSent();
});

/**
 * Ask from separate processes at the same moment, on a shared SQLite file.
 * SQLite has no row locks, so immediate transactions stand in for the owner lock.
 *
 * @param  list<string|null>  $keys  One process per key.
 * @return array{statuses: list<int>, completed: int}
 */
function askSimultaneously(int $completed, array $keys): array
{
    $database = tempnam(sys_get_temp_dir(), 'quota');
    $default  = config('database.default');

    try {
        config([
            'database.connections.parallel' => [
                ...config('database.connections.sqlite'),
                'database'         => $database,
                'busy_timeout'     => 10_000,
                'transaction_mode' => 'IMMEDIATE',
            ],
            'database.default' => 'parallel',
        ]);
        Artisan::call('migrate', ['--force' => true]);

        $owner   = User::factory()->create();
        $request = makeQuotaRequest($owner);
        completeQuotaQuestions($owner, $completed);
        DB::disconnect('parallel');

        $startAt   = microtime(true) + 0.5;
        $processes = [];

        foreach ($keys as $index => $key) {
            $process = pcntl_fork();

            if ($process === 0) {
                try {
                    // The answer outlasts every other process's quota check.
                    Http::fake(['*' => static function () {
                        usleep(500_000);

                        return Http::response(QUOTA_TEST_DONE, 200, ['Content-Type' => 'text/event-stream']);
                    }]);
                    time_sleep_until($startAt);
                    $response = askQuotaQuestion($owner, $request, $key);
                    file_put_contents("{$database}.{$index}", $response->getStatusCode());

                    if ($response->isOk()) {
                        $response->streamedContent();
                    }
                } finally {
                    // Ends the copy without running the test runner's shutdown.
                    posix_kill(posix_getpid(), SIGKILL);
                }
            }

            $processes[] = $process;
        }

        foreach ($processes as $process) {
            pcntl_waitpid($process, $status);
        }

        $statuses = array_map(
            static fn (int $index): int => (int) @file_get_contents("{$database}.{$index}"),
            array_keys($keys),
        );
        sort($statuses);

        return [
            'statuses'  => $statuses,
            'completed' => DB::table('assistant_questions')->whereNull('reserved_until')->count(),
        ];
    } finally {
        DB::purge('parallel');
        config(['database.default' => $default]);
        array_map(unlink(...), glob("{$database}*") ?: []);
    }
}

test('simultaneous questions cannot exceed the quota', function (): void {
    expect(askSimultaneously(completed: 8, keys: array_fill(0, 6, null)))
        ->toBe(['statuses' => [200, 200, 409, 409, 409, 409], 'completed' => 10]);
})->skip(! function_exists('pcntl_fork'), 'Needs the pcntl extension.');

test('simultaneous copies of one question are answered once', function (): void {
    expect(askSimultaneously(completed: 0, keys: array_fill(0, 4, (string) Str::uuid())))
        ->toBe(['statuses' => [200, 409, 409, 409], 'completed' => 1]);
})->skip(! function_exists('pcntl_fork'), 'Needs the pcntl extension.');
