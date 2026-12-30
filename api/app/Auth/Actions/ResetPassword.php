<?php

declare(strict_types=1);

namespace App\Auth\Actions;

use App\Auth\Services\AccountTokenService;
use App\Auth\Services\AuthMailer;
use App\Auth\Services\SessionService;
use App\Exceptions\ApiException;
use App\Mcp\Services\ConnectedApps;
use App\Models\AccountToken;
use App\Models\Session;
use Illuminate\Support\Facades\DB;

final readonly class ResetPassword
{
    public function __construct(
        private AccountTokenService $accountTokens,
        private SessionService $sessions,
        private AuthMailer $mailer,
        private ConnectedApps $connectedApps,
    ) {}

    public function handle(array $attributes): Session
    {
        return DB::transaction(function () use ($attributes): Session {
            $token = $this->accountTokens->find(
                $attributes['token'],
                AccountToken::PURPOSE_PASSWORD_RESET,
            );

            if (! $token instanceof AccountToken) {
                throw ApiException::invalidToken();
            }

            $user = $token->user;

            if ($user->password === null) {
                throw ApiException::passwordNotSupported();
            }

            if (! $this->accountTokens->claim($token)) {
                throw ApiException::invalidToken();
            }

            $user->update(['password' => $attributes['password']]);

            $session = $this->sessions->issue($user);
            $this->sessions->revokeAllExcept($user, $session);
            $this->connectedApps->disconnect($user);

            DB::afterCommit(fn () => $this->mailer->sendPasswordChanged($user));

            return $session;
        });
    }
}
