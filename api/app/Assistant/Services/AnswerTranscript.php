<?php

declare(strict_types=1);

namespace App\Assistant\Services;

use App\Models\AssistantMessage;

/**
 * What one answer stream has relayed so far, and the saved message it fills.
 * Without a message, as for a question about several files, nothing is saved.
 */
final class AnswerTranscript
{
    private string $answer = '';

    /** @var array<int, int|null> Pages by citation number. */
    private array $pages = [];

    private bool $completed = false;

    public function __construct(private readonly ?AssistantMessage $message) {}

    public function addText(string $text): void
    {
        $this->answer .= $text;
    }

    public function addCitation(int $number, ?int $page): void
    {
        $this->pages[$number] = $page;
    }

    public function hasCitation(int $number): bool
    {
        return array_key_exists($number, $this->pages);
    }

    /**
     * Save the final answer. A not-found one replaces the streamed text with
     * the AI's explanation, as the owner sees it.
     *
     * @param  list<int>  $citations
     */
    public function complete(bool $found, array $citations, string $explanation): void
    {
        $this->message?->update([
            'answer'    => $found ? $this->answer : $explanation,
            'citations' => array_map(fn (int $number): array => ['n' => $number, 'page' => $this->pages[$number]], $citations),
            'status'    => $found ? 'answered' : 'not_found',
        ]);

        $this->completed = true;
    }

    /** Keep the partial text of an answer that did not complete. */
    public function interrupt(): void
    {
        if (! $this->completed && $this->answer !== '') {
            $this->message?->update(['answer' => $this->answer, 'citations' => [], 'status' => 'incomplete']);
        }
    }
}
