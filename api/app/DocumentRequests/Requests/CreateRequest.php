<?php

declare(strict_types=1);

namespace App\DocumentRequests\Requests;

use App\Billing\Plan;
use App\DocumentRequests\Services\MagicLinkService;
use App\Models\User;
use Illuminate\Foundation\Http\FormRequest;

class CreateRequest extends FormRequest
{
    /**
     * The rules for an owner on this plan, shared with the MCP tool.
     *
     * @return array<string, list<string>>
     */
    public static function rulesFor(Plan $plan): array
    {
        return [
            'title'         => ['required', 'string', 'min:1', 'max:200'],
            'items'         => ['required', 'array', 'min:1', 'max:'.$plan->itemsPerRequestLimit()],
            'items.*'       => ['required', 'array'],
            'items.*.label' => ['required', 'string', 'min:1', 'max:200'],
            'expiresInDays' => ['sometimes', 'integer', 'between:1,'.MagicLinkService::MAX_DAYS],
        ];
    }

    /**
     * Trim and collapse the spaces in the title and labels.
     *
     * @param  array<string, mixed>  $input
     * @return array<string, mixed>
     */
    public static function normalize(array $input): array
    {
        if (is_string($input['title'] ?? null)) {
            $input['title'] = self::collapse($input['title']);
        }

        if (is_array($input['items'] ?? null)) {
            $input['items'] = array_map(
                static fn (mixed $item): mixed => is_array($item) && is_string($item['label'] ?? null)
                    ? [...$item, 'label' => self::collapse($item['label'])]
                    : $item,
                $input['items'],
            );
        }

        return $input;
    }

    public function authorize(): bool
    {
        return true;
    }

    public function rules(): array
    {
        $user = $this->user();

        return self::rulesFor($user instanceof User ? $user->effectivePlan() : Plan::Free);
    }

    protected function prepareForValidation(): void
    {
        $this->merge(self::normalize($this->only(['title', 'items'])));
    }

    private static function collapse(string $text): string
    {
        return preg_replace('/\s+/u', ' ', trim($text)) ?? '';
    }
}
