<?php

declare(strict_types=1);

namespace App\Assistant\Services;

use App\Exceptions\ApiException;
use App\Models\AssistantMessage;
use App\Models\Document;
use App\Models\User;
use Illuminate\Database\Eloquent\Builder;
use Illuminate\Database\Eloquent\Collection;
use Illuminate\Support\Facades\DB;

/**
 * The saved Ask AI conversation of one document. It belongs to the document,
 * not its item, so a file uploaded again starts an empty one.
 */
final class ConversationService
{
    private const int PAGE_SIZE = 30;

    /** The most earlier exchanges sent with a question; the AI service trims them to its token budget. */
    private const int HISTORY_LIMIT = 30;

    private const int HISTORY_ANSWER_LIMIT = 4000;

    /**
     * The document on an item of the owner's request.
     *
     * @throws ApiException
     */
    public function document(User $owner, string $requestId, string $itemId): Document
    {
        $document = Document::query()
            ->with('requestItem')
            ->where('request_item_id', $itemId)
            ->whereHas('requestItem.request', static fn (Builder $query): Builder => $query
                ->whereKey($requestId)
                ->where('owner_id', $owner->getKey()))
            ->first();

        if (! $document instanceof Document) {
            throw new ApiException('not_found', 'Not found.', 404);
        }

        return $document;
    }

    /**
     * The newest messages, or those before `$cursor`, oldest first.
     *
     * @return array{messages: Collection<int, AssistantMessage>, nextCursor: string|null}
     */
    public function page(Document $document, ?string $cursor = null): array
    {
        $messages = AssistantMessage::query()
            ->where('document_id', $document->getKey())
            ->when($cursor !== null, static fn (Builder $query): Builder => $query->where('id', '<', $cursor))
            ->orderByDesc('id')
            ->limit(self::PAGE_SIZE + 1)
            ->get();

        $hasMore  = $messages->count() > self::PAGE_SIZE;
        $messages = $messages->take(self::PAGE_SIZE)->reverse()->values();
        $messages->each(static fn (AssistantMessage $message): AssistantMessage => $message->setRelation('document', $document));

        return [
            'messages'   => $messages,
            'nextCursor' => $hasMore ? $messages->first()?->id : null,
        ];
    }

    public function clear(Document $document): void
    {
        AssistantMessage::query()->where('document_id', $document->getKey())->delete();
    }

    /**
     * The latest completed exchanges, oldest first, as context for a new question.
     *
     * @return list<array{question: string, answer: string}>
     */
    public function history(string $documentId): array
    {
        return AssistantMessage::query()
            ->where('document_id', $documentId)
            ->whereIn('status', ['answered', 'not_found'])
            ->orderByDesc('id')
            ->limit(self::HISTORY_LIMIT)
            ->get()
            ->reverse()
            ->map(static fn (AssistantMessage $message): array => [
                'question' => $message->question,
                'answer'   => $message->answer === ''
                    ? 'No answer was found in this file.'
                    : mb_substr($message->answer, 0, self::HISTORY_ANSWER_LIMIT),
            ])
            ->values()
            ->all();
    }

    /**
     * Save a question before the AI is called, so a failed or interrupted one
     * is kept as incomplete. Asking it again replaces its incomplete attempts.
     */
    public function start(string $documentId, string $question): AssistantMessage
    {
        return DB::transaction(function () use ($documentId, $question): AssistantMessage {
            // The text is encrypted, so it can only be compared here.
            $attempts = AssistantMessage::query()
                ->where('document_id', $documentId)
                ->where('status', 'incomplete')
                ->get()
                ->filter(static fn (AssistantMessage $message): bool => $message->question === $question);

            AssistantMessage::query()->whereKey($attempts->modelKeys())->delete();

            return AssistantMessage::query()->create([
                'document_id' => $documentId,
                'question'    => $question,
                'answer'      => '',
                'citations'   => [],
                'status'      => 'incomplete',
                'created_at'  => now(),
            ]);
        });
    }
}
