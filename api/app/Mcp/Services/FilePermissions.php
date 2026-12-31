<?php

declare(strict_types=1);

namespace App\Mcp\Services;

use App\Models\Document;
use App\Models\User;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Log;
use Illuminate\Support\Str;

/**
 * Which files an owner lets an AI app read. A permission binds one owner, one
 * app, and one version of one file; the rules are in docs/ai.md.
 */
final class FilePermissions
{
    private const int QUESTION_MINUTES = 10;

    /**
     * Whether the owner lets the app read this version of the file, now.
     */
    public function allows(User $owner, string $appId, Document $document): bool
    {
        return DB::table('mcp_file_permissions')->where($this->subject($owner, $appId, $document))->exists();
    }

    /**
     * Store a question for the owner, and return its id.
     */
    public function ask(User $owner, string $appId, Document $document): string
    {
        $id = (string) Str::uuid();

        DB::table('mcp_file_questions')->where('expires_at', '<=', now())->delete();
        DB::table('mcp_file_questions')->insert([
            'id'         => $id,
            'expires_at' => now()->addMinutes(self::QUESTION_MINUTES),
            ...$this->subject($owner, $appId, $document),
        ]);

        $this->record('An AI app asked to read a file.', $owner, $appId, $document);

        return $id;
    }

    /**
     * Use up a question, and save the permission if the owner allowed it. False
     * if Sendocs did not ask this app about this file, or the question expired
     * or was already answered. Answers and disconnect() wait for each other, so
     * a removed permission never comes back.
     */
    public function answer(User $owner, string $appId, Document $document, string $questionId, bool $allowed): bool
    {
        $subject = $this->subject($owner, $appId, $document);

        $answered = Str::isUuid($questionId) && DB::transaction(function () use ($owner, $document, $questionId, $allowed, $subject): bool {
            $this->lock($owner);

            // The file first, as deleting it does, so the two never deadlock.
            Document::query()->whereKey($document->getKey())->lockForUpdate()->first();

            $used = DB::table('mcp_file_questions')
                ->where('id', $questionId)
                ->where($subject)
                ->where('expires_at', '>', now())
                ->delete();

            // Deleting the file deletes its questions too.
            if ($used !== 1) {
                return false;
            }

            if ($allowed) {
                DB::table('mcp_file_permissions')->insertOrIgnore(['id' => (string) Str::uuid(), 'created_at' => now(), ...$subject]);
            }

            return true;
        });

        if ($answered) {
            $this->record($allowed ? 'An AI app was allowed to read a file.' : 'An AI app was refused a file.', $owner, $appId, $document);
        }

        return $answered;
    }

    /**
     * Remove everything the owner allowed one app, and its open questions. Call
     * it in the transaction that ends the app's access.
     */
    public function forget(User $owner, string $appId): void
    {
        $this->lock($owner);

        foreach (['mcp_file_questions', 'mcp_file_permissions'] as $table) {
            DB::table($table)->where('owner_id', $owner->getKey())->where('client_id', $appId)->delete();
        }
    }

    /**
     * Log who read what, never the text.
     */
    public function record(string $event, User $owner, string $appId, Document $document): void
    {
        Log::info($event, ['owner_id' => $owner->getKey(), 'app_id' => $appId, 'document_id' => $document->getKey()]);
    }

    private function lock(User $owner): void
    {
        User::query()->whereKey($owner->getKey())->lockForUpdate()->first();
    }

    /**
     * @return array{owner_id: string, client_id: string, document_id: string, sha256: string}
     */
    private function subject(User $owner, string $appId, Document $document): array
    {
        return [
            'owner_id'    => (string) $owner->getKey(),
            'client_id'   => $appId,
            'document_id' => (string) $document->getKey(),
            'sha256'      => $document->sha256,
        ];
    }
}
