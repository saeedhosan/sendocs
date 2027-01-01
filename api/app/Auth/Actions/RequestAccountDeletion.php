<?php

declare(strict_types=1);

namespace App\Auth\Actions;

use App\Auth\Services\AccountTokenService;
use App\Auth\Services\AuthMailer;
use App\Exceptions\ApiException;
use App\Models\AccountToken;
use App\Models\User;
use Illuminate\Support\Facades\DB;

/**
 * Email the single-use link that confirms deleting an account.
 */
final readonly class RequestAccountDeletion
{
    public function __construct(
        private DeleteAccount $deleteAccount,
        private AccountTokenService $accountTokens,
        private AuthMailer $mailer,
    ) {}

    public function handle(User $user, string $confirm): void
    {
        if (! hash_equals($user->email, $confirm)) {
            throw ApiException::validationFailed([
                'confirm' => ['The confirmation does not match the address on file.'],
            ]);
        }

        $this->deleteAccount->assertNoPaidSubscription($user);

        $token = $this->accountTokens->issue($user, AccountToken::PURPOSE_ACCOUNT_DELETION);

        DB::afterCommit(fn () => $this->mailer->sendDeletionLink($user, $token));
    }
}
