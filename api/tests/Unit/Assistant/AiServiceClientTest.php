<?php

declare(strict_types=1);

use App\Assistant\Services\AiServiceClient;
use App\Exceptions\ApiException;
use GuzzleHttp\Psr7\Utils;
use Illuminate\Http\Client\ConnectionException;
use Illuminate\Http\Client\Request;
use Illuminate\Support\Facades\Http;

beforeEach(function (): void {
    config([
        'services.ai.url'   => 'http://ai:3001',
        'services.ai.token' => 'test-service-token',
    ]);
});

test('sends the file as the body and the other fields as the query', function (): void {
    Http::fake([
        '*' => Http::response(['status' => 'ready', 'chunks' => 4, 'model' => 'embedding-model']),
    ]);

    $fields = [
        'documentId'   => '00000000-0000-4000-8000-000000000001',
        'requestId'    => '00000000-0000-4000-8000-000000000002',
        'ownerId'      => '00000000-0000-4000-8000-000000000003',
        'generation'   => 1,
        'checksum'     => str_repeat('a', 64),
        'mimeType'     => 'application/pdf',
        'maxBytes'     => 10485760,
        'indexVersion' => null,
    ];

    expect(app(AiServiceClient::class)->ingest($fields, Utils::streamFor('%PDF-1.7 file bytes')))->toBe([
        'status' => 'ready',
        'chunks' => 4,
        'model'  => 'embedding-model',
    ]);

    Http::assertSent(fn (Request $request): bool => str_starts_with($request->url(), 'http://ai:3001/v1/ingest?')
        && $request->hasHeader('Authorization', 'Bearer test-service-token')
        && $request->hasHeader('Content-Type', 'application/octet-stream')
        && $request->body()  === '%PDF-1.7 file bytes'
        && queryOf($request) === [
            'documentId' => '00000000-0000-4000-8000-000000000001',
            'requestId'  => '00000000-0000-4000-8000-000000000002',
            'ownerId'    => '00000000-0000-4000-8000-000000000003',
            'generation' => '1',
            'checksum'   => str_repeat('a', 64),
            'mimeType'   => 'application/pdf',
            'maxBytes'   => '10485760',
        ]);
});

test('sends a re-embed as JSON without the file', function (): void {
    Http::fake(['*' => Http::response(['status' => 'file_needed', 'chunks' => 0, 'model' => 'm', 'indexVersion' => 'v2'])]);

    $fields = [
        'documentId'   => '00000000-0000-4000-8000-000000000001',
        'requestId'    => '00000000-0000-4000-8000-000000000002',
        'ownerId'      => '00000000-0000-4000-8000-000000000003',
        'generation'   => 2,
        'checksum'     => str_repeat('b', 64),
        'indexVersion' => 'v2',
    ];

    expect(app(AiServiceClient::class)->reembed($fields))->toMatchArray(['status' => 'file_needed']);

    Http::assertSent(fn (Request $request): bool => $request->url() === 'http://ai:3001/v1/reembed'
        && $request->method()                                       === 'POST'
        && $request->hasHeader('Authorization', 'Bearer test-service-token')
        && $request->isJson()
        && $request->data() === $fields);
});

test('relays a re-embed conflict with its own code', function (): void {
    Http::fake(['*' => Http::response(['error' => ['code' => 'index_retired', 'message' => 'Retired.']], 409)]);

    expect(fn () => app(AiServiceClient::class)->reembed([
        'documentId'   => '00000000-0000-4000-8000-000000000001',
        'requestId'    => '00000000-0000-4000-8000-000000000002',
        'ownerId'      => '00000000-0000-4000-8000-000000000003',
        'generation'   => 2,
        'checksum'     => str_repeat('b', 64),
        'indexVersion' => 'v2',
    ]))->toThrow(function (ApiException $exception): void {
        expect($exception->errorCode)->toBe('index_retired');
    });
});

test('returns the answer response as a stream', function (): void {
    Http::fake([
        '*' => Http::response("event: token\ndata: {\"text\":\"Hello\"}\n\n", 200, ['Content-Type' => 'text/event-stream']),
    ]);

    $response = app(AiServiceClient::class)->answer([
        'requestId'   => '00000000-0000-4000-8000-000000000002',
        'ownerId'     => '00000000-0000-4000-8000-000000000003',
        'documentIds' => ['00000000-0000-4000-8000-000000000001'],
        'question'    => 'What is the invoice total?',
    ]);

    expect($response->header('Content-Type'))->toContain('text/event-stream');

    Http::assertSent(fn (Request $request): bool => $request->url() === 'http://ai:3001/v1/answer'
        && $request->hasHeader('Authorization', 'Bearer test-service-token')
        && $request->hasHeader('Accept', 'text/event-stream'));
});

test('calls all idempotent deletion endpoints', function (): void {
    Http::fake(['*' => Http::response(null, 204)]);

    $client = app(AiServiceClient::class);
    $id     = '00000000-0000-4000-8000-000000000001';

    $client->deleteDocument($id);
    $client->deleteRequest($id);
    $client->deleteOwner($id);

    Http::assertSentCount(3);
    Http::assertSent(fn (Request $request): bool => $request->method() === 'DELETE'
        && $request->url()                                             === 'http://ai:3001/v1/documents/'.$id);
    Http::assertSent(fn (Request $request): bool => $request->method() === 'DELETE'
        && $request->url()                                             === 'http://ai:3001/v1/requests/'.$id);
    Http::assertSent(fn (Request $request): bool => $request->method() === 'DELETE'
        && $request->url()                                             === 'http://ai:3001/v1/owners/'.$id);
});

test('maps upstream errors to the public unavailable error', function (): void {
    Http::fake(['*' => Http::response(['error' => ['code' => 'internal_error']], 500)]);

    expect(fn () => app(AiServiceClient::class)->deleteOwner('00000000-0000-4000-8000-000000000001'))
        ->toThrow(ApiException::class, 'The AI service is temporarily unavailable.');
});

test('maps connection failures to the public unavailable error', function (): void {
    Http::fake(function (): never {
        throw new ConnectionException('Connection refused.');
    });

    expect(fn () => app(AiServiceClient::class)->deleteOwner('00000000-0000-4000-8000-000000000001'))
        ->toThrow(ApiException::class, 'The AI service is temporarily unavailable.');
});

test('refuses to call the service when credentials are not configured', function (): void {
    config(['services.ai.token' => '']);

    expect(fn () => app(AiServiceClient::class)->deleteOwner('00000000-0000-4000-8000-000000000001'))
        ->toThrow(ApiException::class, 'The AI service is temporarily unavailable.');

    Http::assertNothingSent();
});

test('maps an invalid ingest response to the public unavailable error', function (): void {
    Http::fake(['*' => Http::response('not-json')]);

    expect(fn () => app(AiServiceClient::class)->ingest([
        'documentId' => '00000000-0000-4000-8000-000000000001',
        'requestId'  => '00000000-0000-4000-8000-000000000002',
        'ownerId'    => '00000000-0000-4000-8000-000000000003',
        'generation' => 1,
        'checksum'   => str_repeat('a', 64),
        'mimeType'   => 'application/pdf',
        'maxBytes'   => 10485760,
    ], Utils::streamFor('file')))->toThrow(ApiException::class, 'The AI service is temporarily unavailable.');
});

test('requires deletion endpoints to return no content', function (): void {
    Http::fake(['*' => Http::response(null, 200)]);

    expect(fn () => app(AiServiceClient::class)->deleteOwner('00000000-0000-4000-8000-000000000001'))
        ->toThrow(ApiException::class, 'The AI service is temporarily unavailable.');
});

test('refuses to call the service when its URL is not configured', function (): void {
    config(['services.ai.url' => '']);

    expect(fn () => app(AiServiceClient::class)->deleteOwner('00000000-0000-4000-8000-000000000001'))
        ->toThrow(ApiException::class, 'The AI service is temporarily unavailable.');

    Http::assertNothingSent();
});

test('rejects an answer response that is not an event stream', function (): void {
    Http::fake(['*' => Http::response(['message' => 'unexpected'], 200, ['Content-Type' => 'application/json'])]);

    expect(fn () => app(AiServiceClient::class)->answer([
        'requestId'   => '00000000-0000-4000-8000-000000000002',
        'ownerId'     => '00000000-0000-4000-8000-000000000003',
        'documentIds' => ['00000000-0000-4000-8000-000000000001'],
        'question'    => 'What is the invoice total?',
    ]))->toThrow(ApiException::class, 'The AI service is temporarily unavailable.');
});

test('reads the index versions and switches and prunes them', function (): void {
    Http::fake([
        'http://ai:3001/v1/index' => Http::response([
            'active'    => ['id' => 'old@1536/p1'],
            'target'    => ['id' => 'new@1536/p1'],
            'migrating' => true,
            'documents' => ['active' => 2, 'target' => 1, 'missing' => 1],
        ]),
        'http://ai:3001/v1/index/activate' => Http::response(['active' => ['id' => 'new@1536/p1']]),
        'http://ai:3001/v1/index/prune'    => Http::response(null, 204),
    ]);

    $client = app(AiServiceClient::class);

    expect($client->index())->toMatchArray(['active' => ['id' => 'old@1536/p1'], 'migrating' => true]);

    $client->activateIndex('new@1536/p1');
    $client->pruneIndex('old@1536/p1');

    Http::assertSent(fn (Request $request): bool => $request->url() === 'http://ai:3001/v1/index/activate'
        && $request->data()                                         === ['indexVersion' => 'new@1536/p1']
        && $request->hasHeader('Authorization', 'Bearer test-service-token'));
    Http::assertSent(fn (Request $request): bool => $request->url() === 'http://ai:3001/v1/index/prune');
});

test('keeps the service code of a refused switch', function (): void {
    Http::fake(['*' => Http::response([
        'error' => ['code' => 'index_incomplete', 'message' => 'Not yet.', 'details' => ['missing' => 4]],
    ], 409)]);

    try {
        app(AiServiceClient::class)->activateIndex('new@1536/p1');
        $this->fail('Expected the switch to be refused.');
    } catch (ApiException $apiException) {
        expect($apiException->errorCode)->toBe('index_incomplete')
            ->and($apiException->status)->toBe(409)
            ->and($apiException->details)->toBe(['missing' => 4]);
    }
});

test('treats an index response without versions as unavailable', function (): void {
    Http::fake(['*' => Http::response(['active' => null])]);

    expect(fn () => app(AiServiceClient::class)->index())->toThrow(ApiException::class, 'temporarily unavailable');
});
