<?php

declare(strict_types=1);

namespace App\Assistant\Services;

use App\Exceptions\ApiException;
use App\Models\DocumentRequest;
use App\Models\User;
use Illuminate\Contracts\Encryption\DecryptException;
use Illuminate\Support\Facades\Crypt;
use JsonException;

/**
 * Who a tool call is for and which request it may read. The API issues it as
 * an encrypted token that the AI service can only pass back, so neither the
 * service nor a model can choose another owner or request.
 */
final readonly class ToolContext
{
    /** Outlasts one streamed answer. */
    private const int LIFETIME_SECONDS = 300;

    /** Keeps other values encrypted with the application key from passing as a context. */
    private const string PURPOSE = 'assistant-tools';

    private function __construct(
        public User $owner,
        public string $requestId,
    ) {}

    public static function issue(User $owner, DocumentRequest $request): string
    {
        return Crypt::encryptString(json_encode([
            'purpose'   => self::PURPOSE,
            'ownerId'   => $owner->getKey(),
            'requestId' => $request->getKey(),
            'expiresAt' => now()->addSeconds(self::LIFETIME_SECONDS)->getTimestamp(),
        ], JSON_THROW_ON_ERROR));
    }

    /**
     * Read a token back. The owner is loaded again, so a deleted account loses
     * access at once.
     *
     * @throws ApiException
     */
    public static function resolve(string $token): self
    {
        try {
            $claims = json_decode(Crypt::decryptString($token), true, flags: JSON_THROW_ON_ERROR);
        } catch (DecryptException|JsonException) {
            throw self::invalid();
        }

        if (
            ! is_array($claims)
            || ($claims['purpose'] ?? null) !== self::PURPOSE
            || ! is_string($claims['ownerId'] ?? null)
            || ! is_string($claims['requestId'] ?? null)
            || ! is_int($claims['expiresAt'] ?? null)
            || $claims['expiresAt'] <= now()->getTimestamp()
        ) {
            throw self::invalid();
        }

        $owner = User::query()->find($claims['ownerId']);

        if (! $owner instanceof User) {
            throw self::invalid();
        }

        return new self($owner, $claims['requestId']);
    }

    private static function invalid(): ApiException
    {
        return new ApiException('invalid_tool_context', 'A valid tool context is required.', 401);
    }
}
