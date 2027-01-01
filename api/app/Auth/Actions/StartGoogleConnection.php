<?php

declare(strict_types=1);

namespace App\Auth\Actions;

use App\Auth\Services\GoogleOAuthService;
use App\Exceptions\ApiException;
use App\Models\User;
use Illuminate\Support\Facades\Hash;

/**
 * Start connecting Google to a signed-in owner.
 *
 * The password is asked for first, so a stolen session cannot add a permanent
 * way into the account.
 */
final readonly class StartGoogleConnection
{
    public function __construct(
        private GoogleOAuthService $google,
    ) {}

    public function handle(User $user, string $password, string $browserBinding): string
    {
        if ($user->password === null) {
            throw ApiException::passwordNotSupported();
        }

        if (! Hash::check($password, $user->password)) {
            throw ApiException::invalidCredentials();
        }

        if ($user->googleIdentity()->exists()) {
            throw ApiException::googleAlreadyConnected();
        }

        return $this->google->generateAuthUrl($browserBinding, $user);
    }
}
