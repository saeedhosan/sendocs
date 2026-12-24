<?php

declare(strict_types=1);

namespace App\Assistant\Services;

use App\Exceptions\ApiException;
use App\Models\DocumentRequest;
use App\Models\User;
use Illuminate\Database\Query\Builder;
use Illuminate\Support\Collection;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;
use Symfony\Component\HttpFoundation\StreamedResponse;
use Throwable;

final readonly class QuestionService
{
    /**
     * Seconds allowed between upstream reads. It stays above the AI client's
     * 60-second read timeout, so a stalled answer ends with an error event.
     */
    private const int STREAM_TIME_LIMIT = 90;

    private const int MESSAGE_LIMIT = 400;

    public function __construct(
        private AiServiceClient $client,
        private CitationMapper $citations,
    ) {}

    /** Answer from every ready document of the request, or only the one on `$itemId`. */
    public function stream(User $owner, DocumentRequest $request, string $question, ?string $itemId = null): StreamedResponse
    {
        $documents = DB::table('documents')
            ->join('request_items', 'request_items.id', '=', 'documents.request_item_id')
            ->join('document_ingestions', 'document_ingestions.document_id', '=', 'documents.id')
            ->where('request_items.request_id', $request->getKey())
            ->where('document_ingestions.status', 'ready')
            ->when($itemId !== null, static fn (Builder $query): Builder => $query->where('request_items.id', $itemId))
            ->get([
                'documents.id',
                'documents.original_name',
                'request_items.id as item_id',
                'request_items.label as item_label',
            ])
            ->keyBy('id');

        if ($documents->isEmpty()) {
            throw new ApiException(
                'qa_not_ready',
                'No uploaded files are ready for questions yet.',
                409,
            );
        }

        $upstream = $this->client->answer([
            'requestId'   => (string) $request->getKey(),
            'ownerId'     => (string) $owner->getKey(),
            'documentIds' => $documents->keys()->map(static fn (int|string $id): string => (string) $id)->values()->all(),
            'question'    => $question,
        ]);

        return response()->stream(function () use ($upstream, $documents, $owner, $request): void {
            $body          = $upstream->toPsrResponse()->getBody();
            $buffer        = '';
            $seenCitations = [];
            $terminal      = false;
            $timeLimit     = (int) ini_get('max_execution_time');

            try {
                while ($body->eof() === false) {
                    // Octane's request limit would cut off a long answer mid-stream.
                    set_time_limit(self::STREAM_TIME_LIMIT);

                    if (connection_aborted()) {
                        break;
                    }

                    $buffer .= $body->read(8192);
                    $buffer = str_replace("\r\n", "\n", $buffer);

                    while (($boundary = strpos($buffer, "\n\n")) !== false) {
                        $frame  = substr($buffer, 0, $boundary);
                        $buffer = substr($buffer, $boundary + 2);

                        if ($this->relayFrame($frame, $documents, $seenCitations, $owner, $request)) {
                            $terminal = true;
                            break 2;
                        }
                    }
                }

                if ($terminal === false && $buffer !== '' && connection_aborted() === 0) {
                    $terminal = $this->relayFrame($buffer, $documents, $seenCitations, $owner, $request);
                }

                if (! $terminal && connection_aborted() === 0) {
                    $this->emitUnavailable();
                }
            } catch (Throwable $throwable) {
                report($throwable);

                if (connection_aborted() === 0) {
                    $this->emitUnavailable();
                }
            } finally {
                $body->close();
                set_time_limit($timeLimit);
            }
        }, 200, [
            'Content-Type'           => 'text/event-stream; charset=utf-8',
            'Cache-Control'          => 'no-cache, no-transform',
            'X-Accel-Buffering'      => 'no',
            'X-Content-Type-Options' => 'nosniff',
        ]);
    }

    /**
     * Process one complete upstream SSE frame. Returns true after a terminal event.
     *
     * @param  Collection<array-key, object>  $documents
     * @param  array<int, true>  $seenCitations
     */
    private function relayFrame(
        string $frame,
        Collection $documents,
        array &$seenCitations,
        User $owner,
        DocumentRequest $request,
    ): bool {
        $event = $this->parseFrame($frame);

        if ($event === null) {
            return false;
        }

        [$name, $data] = $event;

        if ($name === 'citation') {
            $citation = $this->citations->map($data, $documents);

            if ($citation !== null) {
                $seenCitations[$citation['n']] = true;
                $this->emit('citation', $citation);
            }

            return false;
        }

        if ($name === 'stage') {
            if (($data['stage'] ?? null) === 'thinking') {
                $this->emit('stage', ['stage' => 'thinking']);
            }

            return false;
        }

        if ($name === 'token') {
            if (is_string($data['text'] ?? null)) {
                $this->emit('token', ['text' => $data['text']]);
            }

            return false;
        }

        if ($name === 'error') {
            $this->emitUnavailable();

            return true;
        }

        if ($name !== 'done' || ! is_bool($data['found'] ?? null)) {
            return false;
        }

        $numbers      = is_array($data['citations'] ?? null) ? $data['citations'] : [];
        $validNumbers = [];

        foreach ($numbers as $number) {
            if (is_int($number) && isset($seenCitations[$number])) {
                $validNumbers[] = $number;
            }
        }

        $found = $data['found'] && $validNumbers !== [];

        try {
            DB::table('assistant_questions')->insert([
                'id'         => (string) Str::uuid(),
                'owner_id'   => $owner->getKey(),
                'request_id' => $request->getKey(),
                'created_at' => now(),
            ]);
        } catch (Throwable $throwable) {
            report($throwable);
            $this->emitUnavailable();

            return true;
        }

        $result = [
            'found'     => $found,
            'citations' => $found ? array_values(array_unique($validNumbers)) : [],
        ];

        // The AI's own words on why nothing was found.
        if ($data['found'] === false && is_string($data['message'] ?? null) && trim($data['message']) !== '') {
            $result['message'] = Str::limit(trim($data['message']), self::MESSAGE_LIMIT, '');
        }

        $this->emit('done', $result);

        return true;
    }

    /**
     * @return array{0: string, 1: array<string, mixed>}|null
     */
    private function parseFrame(string $frame): ?array
    {
        $name = 'message';
        $data = [];

        foreach (preg_split('/\r?\n/', trim($frame, "\r\n")) ?: [] as $line) {
            if ($line === '' || str_starts_with($line, ':')) {
                continue;
            }

            [$field, $value] = array_pad(explode(':', $line, 2), 2, '');

            if (str_starts_with($value, ' ')) {
                $value = substr($value, 1);
            }

            if ($field === 'event') {
                $name = $value;
            } elseif ($field === 'data') {
                $data[] = $value;
            }
        }

        if ($data === []) {
            return null;
        }

        try {
            $payload = json_decode(implode("\n", $data), true, flags: JSON_THROW_ON_ERROR);
        } catch (Throwable) {
            return null;
        }

        return is_array($payload) ? [$name, $payload] : null;
    }

    private function emitUnavailable(): void
    {
        $this->emit('error', [
            'error' => [
                'code'    => 'ai_unavailable',
                'message' => 'The answer could not be completed.',
            ],
        ]);
    }

    /**
     * @param  array<string, mixed>  $data
     */
    private function emit(string $event, array $data): void
    {
        echo 'event: '.$event."\n";
        echo 'data: '.json_encode($data, JSON_THROW_ON_ERROR | JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE)."\n\n";

        if (ob_get_level() > 0) {
            ob_flush();
        }

        flush();
    }
}
