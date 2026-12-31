<?php

declare(strict_types=1);

namespace App\Assistant\Services;

use App\Exceptions\ApiException;
use Illuminate\Http\Client\ConnectionException;
use Illuminate\Http\Client\PendingRequest;
use Illuminate\Http\Client\Response;
use Illuminate\Support\Facades\Http;
use Psr\Http\Message\StreamInterface;
use RuntimeException;

/**
 * The authenticated HTTP boundary between the Laravel API and the AI service.
 */
final class AiServiceClient
{
    /** Covers reading a scan with the chat model; stays below the job timeout. */
    private const int INGEST_TIMEOUT = 240;

    /**
     * Ingest one document and return its processing result. The file is
     * sent as the request body and the other fields as the query, so the
     * AI service fetches nothing; `checksum` is the file's SHA-256. With
     * `indexVersion`, the document is written to that index version for a
     * migration; a `409` from the service, such as `index_retired`, is
     * thrown with its own code.
     *
     * @param  array{documentId: string, requestId: string, ownerId: string, generation: int, checksum: string, mimeType: string, maxBytes: int, indexVersion?: string|null}  $fields
     * @return array<string, mixed>
     */
    public function ingest(array $fields, StreamInterface $file): array
    {
        $query = array_filter($fields, fn (mixed $value): bool => $value !== null);

        $response = $this->send(
            fn (): Response => $this->request()
                ->timeout(self::INGEST_TIMEOUT)
                ->withQueryParameters($query)
                ->withBody($file, 'application/octet-stream')
                ->post('/v1/ingest'),
            relayConflicts: true,
        );

        return $this->json($response);
    }

    /**
     * Write one document into a migration's index version without its
     * file: the AI service re-embeds the text it holds from the file with
     * this checksum, or answers `file_needed`, and the caller then sends
     * the file with `ingest()`. A `409`, such as `index_retired`, is
     * thrown with its own code.
     *
     * @param  array{documentId: string, requestId: string, ownerId: string, generation: int, checksum: string, indexVersion: string}  $fields
     * @return array<string, mixed>
     */
    public function reembed(array $fields): array
    {
        $response = $this->send(
            fn (): Response => $this->request()->post('/v1/reembed', $fields),
            relayConflicts: true,
        );

        return $this->json($response);
    }

    /**
     * Which of these documents the active index does not hold.
     *
     * @param  list<string>  $documentIds  At most 500.
     * @return list<string>
     */
    public function missingDocuments(array $documentIds): array
    {
        $missing = $this->json($this->send(
            fn (): Response => $this->request()->post('/v1/documents/missing', ['documentIds' => $documentIds]),
        ))['missing'] ?? null;

        if (! is_array($missing)) {
            throw $this->unavailable();
        }

        return array_values(array_intersect($documentIds, $missing));
    }

    /**
     * The stage, durations, attempts, and error of a document's latest
     * ingest into each index version; never its text.
     *
     * @return list<array{indexVersion: string, generation: int, stage: string, status: string, attempts: int, readMs: int|null, embedMs: int|null, errorCode: string|null, leaseUntil: string|null, updatedAt: string}>
     */
    public function ingestions(string $documentId): array
    {
        $ingestions = $this->json($this->send(
            fn (): Response => $this->request()->get('/v1/documents/'.$documentId.'/ingestions'),
        ))['ingestions'] ?? null;

        if (! is_array($ingestions)) {
            throw $this->unavailable();
        }

        /** @var list<array{indexVersion: string, generation: int, stage: string, status: string, attempts: int, readMs: int|null, embedMs: int|null, errorCode: string|null, leaseUntil: string|null, updatedAt: string}> $ingestions */
        return $ingestions;
    }

    /**
     * Part of a file's stored text, by page. Throws `404 text_not_found` when
     * the active index holds no text of a file with this checksum.
     *
     * @param  array{documentId: string, requestId: string, ownerId: string, checksum: string, position: int}  $fields
     * @return array{pages: list<array{page: int|null, text: string}>, nextPosition: int|null}
     */
    public function documentText(array $fields): array
    {
        $result = $this->json($this->send(fn (): Response => $this->request()->post('/v1/documents/text', $fields)));

        if (! is_array($result['pages'] ?? null) || ! array_key_exists('nextPosition', $result)) {
            throw $this->unavailable();
        }

        /** @var array{pages: list<array{page: int|null, text: string}>, nextPosition: int|null} $result */
        return $result;
    }

    /**
     * The active and target embedding index versions and the service's own
     * count of documents the target still lacks.
     *
     * @return array{active: array{id: string}, target: array{id: string}, migrating: bool, documents: array{active: int, target: int, missing: int}}
     */
    public function index(): array
    {
        $result = $this->json($this->send(fn (): Response => $this->request()->get('/v1/index')));

        if (! is_array($result['active'] ?? null) || ! is_string($result['active']['id'] ?? null)
                                                  || ! is_array($result['target'] ?? null) || ! is_string($result['target']['id'] ?? null)) {
            throw $this->unavailable();
        }

        /** @var array{active: array{id: string}, target: array{id: string}, migrating: bool, documents: array{active: int, target: int, missing: int}} $result */
        return $result;
    }

    /**
     * Switch search to an index version. Throws `409 index_incomplete`
     * while the service still lacks documents in it.
     */
    public function activateIndex(string $indexVersion): void
    {
        $this->send(fn (): Response => $this->request()->post('/v1/index/activate', ['indexVersion' => $indexVersion]), relayConflicts: true);
    }

    /**
     * Delete a retired index version and its chunks. Throws `409
     * index_in_use` for the active or building version.
     */
    public function pruneIndex(string $indexVersion): void
    {
        $response = $this->send(fn (): Response => $this->request()->post('/v1/index/prune', ['indexVersion' => $indexVersion]), relayConflicts: true);

        if ($response->status() !== 204) {
            throw $this->unavailable();
        }
    }

    /**
     * Start a streamed answer response. The caller is responsible for relaying
     * the response body to the browser without buffering it.
     *
     * @param  array{requestId: string, ownerId: string, documentIds: list<string>, question: string, history?: list<array{question: string, answer: string}>, files?: list<array{label: string, fileName: string, type: string, sizeBytes: int, uploadedAt: string, status: string, selected: bool}>}  $payload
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
     * @return array<string, mixed>
     */
    private function json(Response $response): array
    {
        $result = $response->json();

        if (! is_array($result)) {
            throw $this->unavailable();
        }

        /** @var array<string, mixed> $result */
        return $result;
    }

    /**
     * Convert transport and upstream failures to one safe public API error.
     * With `$relayConflicts`, a `409` keeps the service's own error code,
     * for internal callers that act on it; it never reaches a browser.
     *
     * @param  callable(): Response  $call
     */
    private function send(callable $call, bool $relayConflicts = false): Response
    {
        try {
            $response = $call();
        } catch (ConnectionException $connectionException) {
            report($connectionException);

            throw $this->unavailable($connectionException);
        }

        if ($response->status() === 429) {
            throw new ApiException(
                'ai_budget_exceeded',
                'Ask AI has reached its limit for today. It resets at midnight UTC.',
                429,
            );
        }

        if ($relayConflicts && $response->status() === 409) {
            $code    = $response->json('error.code');
            $message = $response->json('error.message');
            $details = $response->json('error.details');

            throw new ApiException(
                is_string($code) ? $code : 'conflict',
                is_string($message) ? $message : 'The AI service refused the change.',
                409,
                is_array($details) ? $details : [],
            );
        }

        if ($response->status() === 404 && $response->json('error.code') === 'text_not_found') {
            throw new ApiException('text_not_found', 'The text of this file is not stored.', 404);
        }

        if (! $response->successful()) {
            report(new RuntimeException('AI service returned HTTP '.$response->status()));

            throw $this->unavailable();
        }

        return $response;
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
