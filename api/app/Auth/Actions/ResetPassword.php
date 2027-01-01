<?php

declare(strict_types=1);

namespace App\Auth\Actions;

use App\Auth\Services\AccountTokenService;
use App\Auth\Services\AuthMailer;
use App\Auth\Services\SessionService;
use App\Exceptions\ApiException;
use App\Models\AccountToken;
use App\Models\Session;
use Illuminate\Support\Facades\DB;

final readonly class ResetPassword
{
    public function __construct(
        private AccountTokenService $accountTokens,
        private SessionService $sessions,
        private AuthMailer $mailer,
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

            if (! $this->accountTokens->claim($token)) {
                throw ApiException::invalidToken();
            }

            $hadPassword = $user->password !== null;

            $user->update(['password' => $attributes['password']]);

            $session = $this->sessions->issue($user);
            $this->sessions->revokeAllExcept($user, $session);

            DB::afterCommit(fn () => $hadPassword
                ? $this->mailer->sendPasswordChanged($user)
                : $this->mailer->sendPasswordCreated($user));

            return $session;
        });
    }
}
