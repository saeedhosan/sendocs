<?php

declare(strict_types=1);

use App\Assistant\Services\AiServiceClient;
use App\Exceptions\ApiException;
use Illuminate\Http\Client\ConnectionException;
use Illuminate\Http\Client\Request;
use Illuminate\Support\Facades\Http;

beforeEach(function (): void {
    config([
        'services.ai.url'   => 'http://ai:3001',
        'services.ai.token' => 'test-service-token',
    ]);
});

test('sends the service token and ingest payload and returns the result', function (): void {
    Http::fake([
        '*' => Http::response(['status' => 'ready', 'chunks' => 4, 'model' => 'embedding-model']),
    ]);

    $payload = [
        'documentId'  => '00000000-0000-4000-8000-000000000001',
        'requestId'   => '00000000-0000-4000-8000-000000000002',
        'ownerId'     => '00000000-0000-4000-8000-000000000003',
        'generation'  => 1,
        'mimeType'    => 'application/pdf',
        'downloadUrl' => 'https://storage.example.test/document',
        'maxBytes'    => 10485760,
    ];

    expect(app(AiServiceClient::class)->ingest($payload))->toBe([
        'status' => 'ready',
        'chunks' => 4,
        'model'  => 'embedding-model',
    ]);

    Http::assertSent(fn (Request $request): bool => $request->url() === 'http://ai:3001/v1/ingest'
        && $request->hasHeader('Authorization', 'Bearer test-service-token')
        && $request->data() === $payload);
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
        'documentId'  => '00000000-0000-4000-8000-000000000001',
        'requestId'   => '00000000-0000-4000-8000-000000000002',
        'ownerId'     => '00000000-0000-4000-8000-000000000003',
        'generation'  => 1,
        'mimeType'    => 'application/pdf',
        'downloadUrl' => 'https://storage.example.test/document',
        'maxBytes'    => 10485760,
    ]))->toThrow(ApiException::class, 'The AI service is temporarily unavailable.');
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
