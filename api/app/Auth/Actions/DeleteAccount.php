<?php

declare(strict_types=1);

namespace App\Auth\Actions;

use App\Assistant\Services\AiDeletionOutbox;
use App\Auth\Jobs\RecordDeletedAccount;
use App\Auth\Services\AccountTokenService;
use App\Auth\Services\AuthMailer;
use App\Auth\Services\SessionService;
use App\Exceptions\ApiException;
use App\Models\AccountToken;
use App\Models\RequestItem;
use App\Models\Subscription;
use App\Models\User;
use App\Storage\StorageDeletionOutbox;
use Illuminate\Database\Eloquent\Builder;
use Illuminate\Support\Facades\DB;

final readonly class DeleteAccount
{
    public function __construct(
        private SessionService $sessions,
        private StorageDeletionOutbox $storageDeletionOutbox,
        private AiDeletionOutbox $aiDeletionOutbox,
        private AccountTokenService $accountTokens,
        private AuthMailer $mailer,
    ) {}

    /**
     * Delete the account with the token from the emailed link.
     */
    public function handle(User $user, string $token): void
    {
        DB::transaction(function () use ($user, $token): void {
            // Serialize account deletion with creation of new owned requests.
            $lockedUser = User::query()
                ->whereKey($user->getKey())
                ->lockForUpdate()
                ->first();

            if (! $lockedUser instanceof User) {
                return;
            }

            $this->assertNoPaidSubscription($lockedUser);

            $this->spendToken($lockedUser, $token);

            $email  = $lockedUser->email;
            $record = new RecordDeletedAccount(
                (string) $lockedUser->getKey(),
                $lockedUser->name,
                $email,
                $lockedUser->free_requests_used,
                now(),
            );

            $this->erase($lockedUser);

            // After commit, so a failed deletion leaves no record.
            dispatch($record)->afterCommit();
            DB::afterCommit(fn () => $this->mailer->sendAccountDeleted($email));
        });

        $this->sessions->forgetCookie();
    }

    /**
     * A paid subscription would keep billing a deleted account, so every
     * subscription must have ended, not just be set to cancel.
     */
    public function assertNoPaidSubscription(User $user): void
    {
        $billing = Subscription::query()
            ->where('user_id', $user->getKey())
            ->where(static fn (Builder $query): Builder => $query->whereNull('ends_at')->orWhere('ends_at', '>', now()))
            ->exists();

        if ($billing) {
            throw new ApiException(
                'paid_subscription_active',
                'Cancel your paid subscription and wait for it to end before deleting your account.',
                409,
            );
        }
    }

    /**
     * Delete a locked owner and everything they own, inside the caller's
     * transaction. Stored objects and AI data follow through their outboxes.
     */
    public function erase(User $lockedUser): void
    {
        // Lock every item, including empty ones, so an upload cannot insert
        // metadata after the cleanup keys have been collected.
        $itemIds = RequestItem::query()
            ->join('document_requests', 'document_requests.id', '=', 'request_items.request_id')
            ->where('document_requests.owner_id', $lockedUser->getKey())
            ->orderBy('request_items.id')
            ->lockForUpdate()
            ->pluck('request_items.id')
            ->all();

        $documents = DB::table('documents')
            ->whereIn('request_item_id', $itemIds)
            ->get(['storage_key', 'size_bytes']);

        $entries = $documents->map(
            static fn (object $document): array => [
                'storage_key' => $document->storage_key,
                'owner_id'    => (string) $lockedUser->getKey(),
                'size_bytes'  => (int) $document->size_bytes,
            ],
        )->all();

        $this->storageDeletionOutbox->enqueue($entries);
        $this->aiDeletionOutbox->enqueue('owner', (string) $lockedUser->getKey());

        $lockedUser->delete();
    }

    /**
     * Spend the emailed token, which must belong to this owner.
     */
    private function spendToken(User $lockedUser, string $rawToken): void
    {
        $token = $this->accountTokens->find($rawToken, AccountToken::PURPOSE_ACCOUNT_DELETION);

        if (! $token instanceof AccountToken
            || $token->user_id !== $lockedUser->getKey()
            || ! $this->accountTokens->claim($token)) {
            throw ApiException::invalidToken();
        }
    }
}
