<?php

declare(strict_types=1);

namespace App\Auth\Actions;

use App\Assistant\Services\AiDeletionOutbox;
use App\Auth\Services\AuthMailer;
use App\Auth\Services\SessionService;
use App\Exceptions\ApiException;
use App\Models\RequestItem;
use App\Models\Subscription;
use App\Models\User;
use App\Storage\StorageDeletionOutbox;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Hash;

final readonly class DeleteAccount
{
    public function __construct(
        private SessionService $sessions,
        private StorageDeletionOutbox $storageDeletionOutbox,
        private AiDeletionOutbox $aiDeletionOutbox,
        private AuthMailer $mailer,
    ) {}

    public function handle(User $user, array $attributes): void
    {
        if ($user->password === null) {
            throw ApiException::passwordNotSupported();
        }

        if (! Hash::check($attributes['password'], $user->password)) {
            throw ApiException::invalidCredentials();
        }

        if (! hash_equals($user->email, $attributes['confirm'])) {
            throw ApiException::validationFailed([
                'confirm' => ['The confirmation does not match the address on file.'],
            ]);
        }

        DB::transaction(function () use ($user): void {
            // Serialize account deletion with creation of new owned requests.
            $lockedUser = User::query()
                ->whereKey($user->getKey())
                ->lockForUpdate()
                ->first();

            if (! $lockedUser instanceof User) {
                return;
            }

            // A paid subscription would keep billing a deleted account, so every
            // subscription must have ended, not just be set to cancel.
            $billing = Subscription::query()
                ->where('user_id', $lockedUser->getKey())
                ->where(static fn ($query) => $query->whereNull('ends_at')->orWhere('ends_at', '>', now()))
                ->exists();

            if ($billing) {
                throw new ApiException(
                    'paid_subscription_active',
                    'Cancel your paid subscription and wait for it to end before deleting your account.',
                    409,
                );
            }

            $email = $lockedUser->email;

            $this->erase($lockedUser);

            DB::afterCommit(fn () => $this->mailer->sendAccountDeleted($email));
        });

        $this->sessions->forgetCookie();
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
}
