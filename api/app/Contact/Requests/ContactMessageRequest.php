<?php

declare(strict_types=1);

namespace App\Contact\Requests;

use App\Contact\ContactTopic;
use Illuminate\Contracts\Validation\ValidationRule;
use Illuminate\Foundation\Http\FormRequest;
use Illuminate\Validation\Rule;

class ContactMessageRequest extends FormRequest
{
    /**
     * Determine if the user is authorized to make this request.
     */
    public function authorize(): bool
    {
        return true;
    }

    /**
     * Get the validation rules that apply to the request.
     *
     * `website` is a honeypot: the form hides it from people, so only bots
     * fill it in. It is accepted here and checked by the controller, so a bot
     * gets the same answer as a person and learns nothing.
     *
     * @return array<string, ValidationRule|array<mixed>|string>
     */
    public function rules(): array
    {
        return [
            'name'    => ['required', 'string', 'max:100'],
            'email'   => ['required', 'string', Rule::email()->strict(), 'max:254'],
            'topic'   => ['required', Rule::enum(ContactTopic::class)],
            'message' => ['required', 'string', 'min:10', 'max:5000'],
            'website' => ['nullable', 'string', 'max:255'],
        ];
    }

    /**
     * Whether the honeypot field was filled in.
     */
    public function isLikelyBot(): bool
    {
        return filled($this->input('website'));
    }

    /**
     * Normalize the free-text fields before validation.
     */
    protected function prepareForValidation(): void
    {
        $email = $this->input('email');
        $name  = $this->input('name');

        $this->merge(array_filter([
            'email' => is_string($email) ? mb_strtolower(trim($email)) : null,
            'name'  => is_string($name) ? trim((string) preg_replace('/\s+/', ' ', $name)) : null,
        ], fn (?string $value): bool => $value !== null));
    }
}
