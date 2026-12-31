<?php

declare(strict_types=1);

namespace App\Mcp\Tools\Concerns;

use App\Models\User;
use Illuminate\Contracts\Encryption\DecryptException;
use Illuminate\Http\Request as HttpRequest;
use Illuminate\Support\Facades\Crypt;
use Laravel\Mcp\Response;
use Laravel\Mcp\ResponseFactory;

/**
 * Has the owner type a name before anything is deleted. The AI app shows the
 * form; the model itself cannot answer it.
 */
trait ConfirmsDeletion
{
    use AsksOwner;

    private const int CONFIRMATION_MINUTES = 10;

    /**
     * What to answer instead of deleting, or null once the owner has confirmed.
     *
     * @param  string  $id  What is deleted; an answer about anything else is refused.
     * @param  string  $name  What the owner types, such as "title".
     */
    private function unconfirmed(HttpRequest $http, User $owner, string $id, string $question, string $name, string $expected): Response|ResponseFactory|null
    {
        $answer = $http->json('params.inputResponses.'.ConfirmationForm::KEY);

        if (! is_array($answer)) {
            return new ConfirmationForm($question, ['type' => 'string', 'title' => ucfirst($name)], Crypt::encryptString(json_encode([
                'delete'    => $id,
                'owner'     => $owner->getKey(),
                'expiresAt' => now()->addMinutes(self::CONFIRMATION_MINUTES)->getTimestamp(),
            ], JSON_THROW_ON_ERROR)));
        }

        if (! $this->wasAsked($owner, $id, $http->json('params.requestState'))) {
            return Response::error('The confirmation is invalid or has expired. Nothing was deleted.');
        }

        if (($answer['action'] ?? null) !== 'accept') {
            return Response::text('The owner did not confirm. Nothing was deleted.');
        }

        $typed = data_get($answer, 'content.'.ConfirmationForm::KEY);

        if (! is_string($typed) || trim($typed) !== $expected) {
            return Response::error("The {$name} did not match. Nothing was deleted.");
        }

        return null;
    }

    /**
     * Whether Sendocs asked this owner about this deletion, recently. The state comes
     * back through the app, so it is encrypted and signed.
     */
    private function wasAsked(User $owner, string $id, mixed $state): bool
    {
        try {
            $asked = json_decode(Crypt::decryptString(is_string($state) ? $state : ''), true);
        } catch (DecryptException) {
            return false;
        }

        return is_array($asked)
            && ($asked['delete'] ?? null) === $id
            && ($asked['owner'] ?? null)  === $owner->getKey()
            && ($asked['expiresAt'] ?? 0) > now()->getTimestamp();
    }
}
