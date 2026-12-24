<?php

declare(strict_types=1);

use App\Models\AssistantMessage;
use App\Models\Document;
use App\Models\DocumentRequest;
use App\Models\RequestItem;
use App\Models\User;
use Illuminate\Http\Client\ConnectionException;
use Illuminate\Http\Client\Request as ClientRequest;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Str;
use Illuminate\Testing\TestResponse;

/** An owner's request with one file that is ready for questions. */
function conversationItem(User $owner): RequestItem
{
    $request = DocumentRequest::query()->create([
        'owner_id'   => $owner->getKey(),
        'title'      => 'Conversation',
        'token_hash' => hash('sha256', Str::random(64)),
        'expires_at' => now()->addDays(14),
    ]);
    $item = $request->items()->create(['label' => 'Invoice', 'position' => 1]);
    uploadConversationFile($item);

    return $item;
}

function uploadConversationFile(RequestItem $item): Document
{
    $document = $item->document()->create([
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

    return $document;
}

function conversationUrl(RequestItem $item, string $path = 'conversation'): string
{
    return "/api/v1/requests/{$item->request_id}/items/{$item->getKey()}/{$path}";
}

/** @param array<string, mixed> $payload */
function asConversationOwner(User $owner, string $method, string $url, array $payload = []): TestResponse
{
    $session = issueSessionFor($owner);
    test()->withCredentials();
    useDevice(queuedSessionToken());

    return test()->json($method, $url, $payload, ['X-CSRF-Token' => csrfFor($session)]);
}

function askInConversation(User $owner, RequestItem $item, string $question): string
{
    return asConversationOwner($owner, 'POST', "/api/v1/requests/{$item->request_id}/questions", [
        'question' => $question,
        'itemId'   => $item->getKey(),
    ])->assertOk()->streamedContent();
}

/** @param list<array{0: string, 1: array<string, mixed>}> $events */
function fakeAnswer(array $events): void
{
    $body = implode('', array_map(
        static fn (array $event): string => "event: {$event[0]}\ndata: ".json_encode($event[1])."\n\n",
        $events,
    ));

    Http::fake(['*' => Http::response($body, 200, ['Content-Type' => 'text/event-stream'])]);
}

function saveMessage(RequestItem $item, string $question, string $status = 'answered', string $answer = 'An answer.'): AssistantMessage
{
    return AssistantMessage::query()->create([
        'document_id' => $item->document()->firstOrFail()->getKey(),
        'question'    => $question,
        'answer'      => $answer,
        'citations'   => [],
        'status'      => $status,
        'created_at'  => now(),
    ]);
}

beforeEach(function (): void {
    config([
        'services.ai.url'   => 'http://ai:3001',
        'services.ai.token' => 'test-service-token',
    ]);

    $this->owner = User::factory()->create();
    $this->item  = conversationItem($this->owner);
});

test('saves an answered question with only its cited pages and returns it', function (): void {
    $documentId = $this->item->document()->firstOrFail()->getKey();
    fakeAnswer([
        ['citation', ['n' => 1, 'documentId' => $documentId, 'page' => 2]],
        ['citation', ['n' => 2, 'documentId' => $documentId, 'page' => 5]],
        ['token', ['text' => 'It is ']],
        ['token', ['text' => '$120 [1].']],
        ['done', ['found' => true, 'citations' => [1]]],
    ]);
    askInConversation($this->owner, $this->item, 'What is the total?');

    asConversationOwner($this->owner, 'GET', conversationUrl($this->item))
        ->assertOk()
        ->assertJsonCount(1, 'data')
        ->assertJsonPath('nextCursor', null)
        ->assertJsonPath('data.0.question', 'What is the total?')
        ->assertJsonPath('data.0.answer', 'It is $120 [1].')
        ->assertJsonPath('data.0.status', 'answered')
        ->assertJsonPath('data.0.citations', [[
            'n'            => 1,
            'itemId'       => $this->item->getKey(),
            'itemLabel'    => 'Invoice',
            'originalName' => 'invoice.pdf',
            'page'         => 2,
        ]]);

    Http::assertSentCount(1);
});

test('encrypts the question and answer at rest', function (): void {
    saveMessage($this->item, 'What is the salary?', answer: 'It is $9,000.');

    $row = DB::table('assistant_messages')->first();

    expect($row->question)->not->toContain('salary')
        ->and($row->answer)->not->toContain('9,000');
});

test('saves the explanation, not the withdrawn text, of a not-found answer', function (): void {
    fakeAnswer([
        ['token', ['text' => 'A guess']],
        ['done', ['found' => false, 'citations' => [], 'message' => 'There is no total here.']],
    ]);
    askInConversation($this->owner, $this->item, 'What is the total?');

    expect(AssistantMessage::query()->sole())
        ->status->toBe('not_found')
        ->answer->toBe('There is no total here.');
});

test('keeps an interrupted question with its partial answer', function (array $events, string $answer): void {
    fakeAnswer($events);
    askInConversation($this->owner, $this->item, 'What is the total?');

    expect(AssistantMessage::query()->sole())
        ->status->toBe('incomplete')
        ->question->toBe('What is the total?')
        ->answer->toBe($answer);
})->with([
    'after some text' => [[['token', ['text' => 'It is']], ['error', []]], 'It is'],
    'before any text' => [[['stage', ['stage' => 'thinking']]], ''],
]);

test('keeps the question as incomplete when the AI service fails before streaming', function (Closure $failure): void {
    Http::fake($failure);

    asConversationOwner($this->owner, 'POST', "/api/v1/requests/{$this->item->request_id}/questions", [
        'question' => 'What is the total?',
        'itemId'   => $this->item->getKey(),
    ])->assertServiceUnavailable();

    asConversationOwner($this->owner, 'GET', conversationUrl($this->item))
        ->assertOk()
        ->assertJsonCount(1, 'data')
        ->assertJsonPath('data.0.question', 'What is the total?')
        ->assertJsonPath('data.0.answer', '')
        ->assertJsonPath('data.0.status', 'incomplete');

    expect(DB::table('assistant_questions')->count())->toBe(0);
})->with([
    'refused'      => [fn (): Closure => fn () => Http::response(status: 503)],
    'unreachable'  => [fn (): Closure => fn (): never => throw new ConnectionException('Connection refused')],
    'not a stream' => [fn (): Closure => fn () => Http::response('{}')],
]);

test('replaces only the incomplete attempts of a question that is asked again', function (): void {
    saveMessage($this->item, 'What is the total?', 'answered', 'It was $100.');
    saveMessage($this->item, 'What is the total?', 'incomplete', 'It is');
    saveMessage($this->item, 'Who signed it?', 'incomplete', '');
    $other = conversationItem($this->owner);
    saveMessage($other, 'What is the total?', 'incomplete', '');

    fakeAnswer([['done', ['found' => false, 'citations' => [], 'message' => 'No total here.']]]);
    askInConversation($this->owner, $this->item, 'What is the total?');

    $messages = asConversationOwner($this->owner, 'GET', conversationUrl($this->item))->assertOk()->json('data');

    expect(array_map(static fn (array $message): array => [$message['question'], $message['answer']], $messages))->toBe([
        ['What is the total?', 'It was $100.'],
        ['Who signed it?', ''],
        ['What is the total?', 'No total here.'],
    ])->and(AssistantMessage::query()->where('document_id', $other->document()->firstOrFail()->getKey())->count())->toBe(1);
});

test('keeps one message when a question fails, is retried, and is then answered', function (): void {
    Http::fakeSequence()
        ->pushStatus(503)
        ->push("event: token\ndata: {\"text\":\"It is\"}\n\n", 200, ['Content-Type' => 'text/event-stream'])
        ->push("event: done\ndata: {\"found\":false,\"citations\":[],\"message\":\"No total here.\"}\n\n", 200, ['Content-Type' => 'text/event-stream']);

    $url      = "/api/v1/requests/{$this->item->request_id}/questions";
    $question = ['question' => 'What is the total?', 'itemId' => $this->item->getKey()];

    asConversationOwner($this->owner, 'POST', $url, $question)->assertServiceUnavailable();
    expect(AssistantMessage::query()->sole()->status)->toBe('incomplete');

    askInConversation($this->owner, $this->item, 'What is the total?');
    expect(AssistantMessage::query()->sole())->status->toBe('incomplete')->answer->toBe('It is');

    askInConversation($this->owner, $this->item, 'What is the total?');
    expect(AssistantMessage::query()->sole())->status->toBe('not_found')->answer->toBe('No total here.');
});

test('sends the completed exchanges about this file as context, oldest first', function (): void {
    fakeAnswer([['done', ['found' => false, 'citations' => []]]]);
    saveMessage($this->item, 'First?', answer: 'One [1].');
    saveMessage($this->item, 'Cut off?', 'incomplete');
    saveMessage($this->item, 'Second?', 'not_found', '');
    saveMessage(conversationItem($this->owner), 'About another file?');

    askInConversation($this->owner, $this->item, 'And then?');

    Http::assertSent(fn (ClientRequest $sent): bool => $sent->data()['question'] === 'And then?'
        && $sent->data()['history']                                              === [
            ['question' => 'First?', 'answer' => 'One [1].'],
            ['question' => 'Second?', 'answer' => 'No answer was found in this file.'],
        ]);
});

test('saves and sends no conversation for a question about the whole request', function (): void {
    fakeAnswer([['done', ['found' => false, 'citations' => []]]]);
    saveMessage($this->item, 'First?');

    asConversationOwner($this->owner, 'POST', "/api/v1/requests/{$this->item->request_id}/questions", ['question' => 'Anything?'])
        ->assertOk()
        ->streamedContent();

    Http::assertSent(fn (ClientRequest $sent): bool => $sent->data()['history'] === []);
    expect(AssistantMessage::query()->count())->toBe(1);
});

test('returns the newest messages first and older ones by cursor', function (): void {
    foreach (range(1, 31) as $number) {
        saveMessage($this->item, "Question {$number}");
    }

    $newest = asConversationOwner($this->owner, 'GET', conversationUrl($this->item))
        ->assertOk()
        ->assertJsonCount(30, 'data')
        ->assertJsonPath('data.0.question', 'Question 2')
        ->assertJsonPath('data.29.question', 'Question 31');

    asConversationOwner($this->owner, 'GET', conversationUrl($this->item).'?cursor='.$newest->json('nextCursor'))
        ->assertOk()
        ->assertJsonCount(1, 'data')
        ->assertJsonPath('data.0.question', 'Question 1')
        ->assertJsonPath('nextCursor', null);

    asConversationOwner($this->owner, 'GET', conversationUrl($this->item).'?cursor=nope')
        ->assertUnprocessable();
});

test('clears only this file and gives no quota back', function (): void {
    $other = conversationItem($this->owner);
    saveMessage($other, 'Keep me?');
    fakeAnswer([['done', ['found' => false, 'citations' => []]]]);
    askInConversation($this->owner, $this->item, 'Forget me?');

    asConversationOwner($this->owner, 'DELETE', conversationUrl($this->item))->assertNoContent();

    expect(AssistantMessage::query()->sole()->question)->toBe('Keep me?')
        ->and(DB::table('assistant_questions')->count())->toBe(1);
});

test('hides the conversation from another owner and without a session', function (): void {
    saveMessage($this->item, 'Private?');

    $this->getJson(conversationUrl($this->item))->assertUnauthorized();

    $stranger = User::factory()->create();
    asConversationOwner($stranger, 'GET', conversationUrl($this->item))->assertNotFound();
    asConversationOwner($stranger, 'DELETE', conversationUrl($this->item))->assertNotFound();

    expect(AssistantMessage::query()->count())->toBe(1);
});

test('needs a csrf token to clear', function (): void {
    saveMessage($this->item, 'Private?');
    issueSessionFor($this->owner);
    test()->withCredentials();
    useDevice(queuedSessionToken());

    $this->deleteJson(conversationUrl($this->item))->assertForbidden();

    expect(AssistantMessage::query()->count())->toBe(1);
});

test('goes with its file, so a new upload starts empty', function (): void {
    saveMessage($this->item, 'About the old file?');

    asConversationOwner($this->owner, 'DELETE', conversationUrl($this->item, 'document'))->assertNoContent();
    asConversationOwner($this->owner, 'GET', conversationUrl($this->item))->assertNotFound();
    expect(AssistantMessage::query()->count())->toBe(0);

    uploadConversationFile($this->item);
    asConversationOwner($this->owner, 'GET', conversationUrl($this->item))->assertOk()->assertJsonCount(0, 'data');
});

test('goes with its request and its account', function (): void {
    saveMessage($this->item, 'About the request?');
    asConversationOwner($this->owner, 'DELETE', "/api/v1/requests/{$this->item->request_id}")->assertNoContent();
    expect(AssistantMessage::query()->count())->toBe(0);

    saveMessage(conversationItem($this->owner), 'About the account?');
    $this->owner->delete();
    expect(AssistantMessage::query()->count())->toBe(0);
});
