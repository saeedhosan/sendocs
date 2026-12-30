<?php

declare(strict_types=1);

namespace App\Auth\Actions;

use App\Auth\Services\AuthMailer;
use App\Auth\Services\SessionService;
use App\Exceptions\ApiException;
use App\Mcp\Services\ConnectedApps;
use App\Models\Session;
use App\Models\User;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Hash;

final readonly class ChangePassword
{
    public function __construct(
        private SessionService $sessions,
        private AuthMailer $mailer,
        private ConnectedApps $connectedApps,
    ) {}

    public function handle(User $user, Session $session, array $attributes): void
    {
        if ($user->password === null) {
            throw ApiException::passwordNotSupported();
        }

        if (! Hash::check($attributes['currentPassword'], $user->password)) {
            throw ApiException::invalidCredentials();
        }

        DB::transaction(function () use ($user, $session, $attributes): void {
            $user->update(['password' => $attributes['password']]);
            $this->sessions->revokeAllExcept($user, $session);
            $this->connectedApps->disconnect($user);

            DB::afterCommit(fn () => $this->mailer->sendPasswordChanged($user));
        });
    }
}
