<?php

declare(strict_types=1);

namespace App\Mcp\Tools;

use Illuminate\Contracts\JsonSchema\JsonSchema;
use Illuminate\JsonSchema\Types\Type;
use Illuminate\Support\Facades\File;
use Illuminate\Support\Str;
use Laravel\Mcp\Request;
use Laravel\Mcp\Response;
use Laravel\Mcp\ResponseFactory;
use Laravel\Mcp\Server\Attributes\Description;
use Laravel\Mcp\Server\Attributes\Name;
use Laravel\Mcp\Server\Tool;
use Laravel\Mcp\Server\Tools\Annotations\IsReadOnly;

#[Name('system_search_help')]
#[Description("Search the Sendocs FAQ for how Sendocs works. It does not search the owner's requests or files.")]
#[IsReadOnly]
class SearchHelpTool extends Tool
{
    private const int LIMIT = 3;

    /**
     * Handle the tool request: the answers that share the most words with the
     * query, or every question when none does, so the app can search again.
     */
    public function handle(Request $request): ResponseFactory
    {
        $input = $request->validate(['query' => ['required', 'string', 'max:200']]);

        /** @var list<array{question: string, answer: string}> $faq */
        $faq = File::json(resource_path('faq.json'), JSON_THROW_ON_ERROR);
        // The FAQ says a link "stays active", but people ask when it expires.
        $words = $this->words(Str::replaceMatches('/\bexpir\w*/iu', 'active', $input['query']));

        $results = collect($faq)
            ->map(fn (array $entry): array => [
                'entry' => $entry,
                'score' => 2 * $this->matches($words, $entry['question'])
                    + $this->matches($words, $entry['answer']),
            ])
            ->where('score', '>', 0)
            ->sortByDesc('score')
            ->take(self::LIMIT)
            ->pluck('entry')
            ->values()
            ->all();

        return Response::structured($results === []
            ? ['results' => [], 'questions' => array_column($faq, 'question')]
            : ['results' => $results]);
    }

    /**
     * Get the tool's input schema.
     *
     * @return array<string, Type>
     */
    public function schema(JsonSchema $schema): array
    {
        return [
            'query' => $schema->string()->max(200)->required()->description('A few keywords in English, such as "client link expiry".'),
        ];
    }

    /**
     * How many of the words are in the text. "uploaded" also matches "upload".
     *
     * @param  list<string>  $words
     */
    private function matches(array $words, string $text): int
    {
        $found = $this->words($text);

        return count(array_filter($words, fn (string $word): bool => array_any(
            $found,
            fn (string $other): bool => str_starts_with($word, $other) || str_starts_with($other, $word),
        )));
    }

    /**
     * The distinct words worth matching, in the singular.
     *
     * @return list<string>
     */
    private function words(string $text): array
    {
        preg_match_all('/[\p{L}\p{N}]{3,}/u', Str::lower($text), $matches);

        return array_values(array_unique(array_map(
            Str::singular(...),
            array_diff($matches[0], ['and', 'are', 'can', 'does', 'for', 'how', 'the', 'what', 'when', 'which', 'who', 'with', 'you', 'your']),
        )));
    }
}
