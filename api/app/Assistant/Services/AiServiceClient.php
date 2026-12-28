<?php

declare(strict_types=1);

namespace App\Assistant\Services;

use App\Exceptions\ApiException;
use Illuminate\Http\Client\ConnectionException;
use Illuminate\Http\Client\PendingRequest;
use Illuminate\Http\Client\Response;
use Illuminate\Support\Facades\Http;
use RuntimeException;

/**
 * The authenticated HTTP boundary between the Laravel API and the AI service.
 */
final class AiServiceClient
{
    public const string BUDGET_EXCEEDED = 'ai_budget_exceeded';

    public const string BUDGET_EXCEEDED_MESSAGE = 'Ask AI has reached its limit for today. It resets at midnight UTC.';

    /** Covers reading a scan with the chat model; stays below the job timeout. */
    private const int INGEST_TIMEOUT = 240;

    /**
     * Ingest one document and return its processing result.
     *
     * @param  array{documentId: string, requestId: string, ownerId: string, generation: int, mimeType: string, downloadUrl: string, maxBytes: int}  $payload
     * @return array<string, mixed>
     */
    public function ingest(array $payload): array
    {
        $response = $this->send(fn (): Response => $this->request()->timeout(self::INGEST_TIMEOUT)->post('/v1/ingest', $payload));
        $result   = $response->json();

        if (! is_array($result)) {
            throw $this->unavailable();
        }

        return $result;
    }

    /**
     * Start a streamed answer response. The caller is responsible for relaying
     * the response body to the browser without buffering it.
     *
     * @param  array{requestId: string, ownerId: string, documentIds: list<string>, question: string, history?: list<array{question: string, answer: string}>}  $payload
     */
    public function answer(array $payload): Response
    {
        $response = $this->send(
            fn (): Response => $this->request()
                ->accept('text/event-stream')
                ->withOptions(['stream' => true])
                ->post('/v1/answer', $payload),
        );

        if (! str_starts_with(strtolower((string) $response->header('Content-Type')), 'text/event-stream')) {
            throw $this->unavailable();
        }

        return $response;
    }

    public function deleteDocument(string $id): void
    {
        $this->delete('/v1/documents/'.$id);
    }

    public function deleteRequest(string $id): void
    {
        $this->delete('/v1/requests/'.$id);
    }

    public function deleteOwner(string $id): void
    {
        $this->delete('/v1/owners/'.$id);
    }

    private function delete(string $path): void
    {
        $response = $this->send(fn (): Response => $this->request()->delete($path));

        if ($response->status() !== 204) {
            throw $this->unavailable();
        }
    }

    private function request(): PendingRequest
    {
        $url   = (string) config('services.ai.url');
        $token = (string) config('services.ai.token');

        if ($url === '' || $token === '') {
            throw $this->unavailable();
        }

        return Http::baseUrl(rtrim($url, '/'))
            ->acceptJson()
            ->withToken($token)
            ->connectTimeout(5)
            ->timeout(60);
    }

    /**
     * Convert transport and upstream failures to one safe public API error.
     *
     * @param  callable(): Response  $call
     */
    private function send(callable $call): Response
    {
        try {
            $response = $call();
        } catch (ConnectionException $connectionException) {
            report($connectionException);

            throw $this->unavailable($connectionException);
        }

        if ($response->status() === 429 && $response->json('error.code') === self::BUDGET_EXCEEDED) {
            throw $this->budgetExceeded();
        }

        if (! $response->successful()) {
            report(new RuntimeException('AI service returned HTTP '.$response->status()));

            throw $this->unavailable();
        }

        return $response;
    }

    /**
     * Today's AI spending limit is used up, for this owner or for everyone.
     * The response does not say which.
     */
    private function budgetExceeded(): ApiException
    {
        return new ApiException(
            self::BUDGET_EXCEEDED,
            self::BUDGET_EXCEEDED_MESSAGE,
            429,
            headers: ['Retry-After' => (string) (int) ceil(now()->diffInSeconds(now('UTC')->addDay()->startOfDay()))],
        );
    }

    private function unavailable(?ConnectionException $previous = null): ApiException
    {
        return new ApiException(
            'ai_unavailable',
            'The AI service is temporarily unavailable. Try again in a moment.',
            503,
            previous: $previous,
        );
    }
}
