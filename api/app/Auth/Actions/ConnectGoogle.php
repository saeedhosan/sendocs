<?php

declare(strict_types=1);

namespace App\Auth\Actions;

use App\Auth\Services\AuthMailer;
use App\Exceptions\ApiException;
use App\Models\AuthIdentity;
use App\Models\User;
use Illuminate\Database\UniqueConstraintViolationException;
use Illuminate\Support\Facades\DB;

/**
 * Store a verified Google account as a second way to sign in.
 *
 * The owner's name and login email stay as they are, and the Google address may
 * differ from the login email, because sign-in matches Google's account id.
 */
final readonly class ConnectGoogle
{
    public function __construct(
        private AuthMailer $mailer,
    ) {}

    /**
     * @param  array{sub: string, email: string, name: string, pictureUrl?: ?string}  $profile
     */
    public function handle(User $user, array $profile): void
    {
        try {
            DB::transaction(function () use ($user, $profile): void {
                // Serialize two attempts by one owner, who may hold one Google account.
                User::query()->whereKey($user->getKey())->lockForUpdate()->first();

                if ($user->googleIdentity()->exists()) {
                    throw ApiException::googleAlreadyConnected();
                }

                AuthIdentity::query()->create([
                    'user_id'     => $user->getKey(),
                    'provider'    => AuthIdentity::PROVIDER_GOOGLE,
                    'provider_id' => $profile['sub'],
                    'picture_url' => $profile['pictureUrl'] ?? null,
                ]);

                DB::afterCommit(fn () => $this->mailer->sendGoogleConnected($user));
            });
        } catch (UniqueConstraintViolationException) {
            // The unique (provider, provider_id) index: another owner has it.
            throw ApiException::googleAccountInUse();
        }
    }
}
