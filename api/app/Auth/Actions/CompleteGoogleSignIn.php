<?php

declare(strict_types=1);

namespace App\Auth\Actions;

use App\Auth\Services\GoogleOAuthService;
use App\Auth\Services\SessionService;
use App\Exceptions\ApiException;
use App\Models\Session;

/**
 * Finish a Google attempt: sign the owner in, or connect Google to the owner
 * who started the attempt from their account settings.
 */
final readonly class CompleteGoogleSignIn
{
    public function __construct(
        private GoogleOAuthService $google,
        private SessionService $sessions,
        private ConnectGoogle $connectGoogle,
    ) {}

    public function handle(string $code, string $state, string $browserBinding, ?Session $current): Session
    {
        $attempt = $this->google->consumeState($state, $browserBinding);

        if ($attempt['connectUserId'] === null) {
            $profile = $this->google->exchangeCode($code, $attempt['verifier']);

            return $this->sessions->issue($this->google->findOrCreateUser($profile));
        }

        if (! $current instanceof Session || $current->user_id !== $attempt['connectUserId']) {
            throw ApiException::oauthFailed('Sign in to the account that started connecting Google, then try again.');
        }

        $this->connectGoogle->handle(
            $current->user,
            $this->google->exchangeCode($code, $attempt['verifier']),
        );

        return $current;
    }
}
