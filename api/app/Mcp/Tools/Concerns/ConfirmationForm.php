<?php

declare(strict_types=1);

namespace App\Mcp\Tools\Concerns;

use Laravel\Mcp\Response;
use Laravel\Mcp\ResponseFactory;

/**
 * A tool result that has the AI app show the owner a form with one field, and
 * call the tool again with the answer. Laravel MCP has no response for this.
 *
 * @see https://modelcontextprotocol.io/specification/2026-07-28/basic/patterns/mrtr
 */
class ConfirmationForm extends ResponseFactory
{
    /**
     * The name of the form, and of its field, in the app's answer.
     */
    public const string KEY = 'confirmation';

    /**
     * @param  array{type: string, title: string}  $field  The field's JSON schema.
     */
    public function __construct(
        private readonly string $message,
        private readonly array $field,
        private readonly string $state,
    ) {
        parent::__construct(Response::text($message));
    }

    /**
     * Replaces the finished tool result with the question.
     *
     * @param  array<string, mixed>  $baseArray
     * @return array<string, mixed>
     */
    public function mergeStructuredContent(array $baseArray): array
    {
        return [
            'resultType'    => 'input_required',
            'inputRequests' => [self::KEY => [
                'method' => 'elicitation/create',
                'params' => [
                    'mode'            => 'form',
                    'message'         => $this->message,
                    'requestedSchema' => [
                        'type'       => 'object',
                        'properties' => [self::KEY => $this->field],
                        'required'   => [self::KEY],
                    ],
                ],
            ]],
            'requestState' => $this->state,
        ];
    }
}
