<?php

declare(strict_types=1);

namespace App\Assistant\Services;

use App\Exceptions\ApiException;
use App\Models\User;
use Illuminate\Database\Query\Builder;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;

/**
 * AI question quota. A question holds its place from before the AI call until
 * its answer completes, so simultaneous questions cannot exceed the plan.
 */
final class QuestionQuota
{
    /**
     * How long an unfinished question holds its place if its process dies.
     * Half of it must outlast one AI read timeout, as `QuestionReservation`
     * renews only between reads.
     */
    public const int LEASE_SECONDS = 180;

    /** @throws ApiException */
    public function ensureAvailable(User $owner): void
    {
        if ($this->sandbox()) {
            return;
        }

        if ($this->used($owner) >= $owner->effectivePlan()->assistantQuestionQuota()) {
            throw new ApiException(
                'question_quota_exhausted',
                'You have used all AI questions available on your current plan.',
                409,
            );
        }
    }

    /**
     * Take one question from the quota before the AI is called. A key that is
     * in progress or completed is refused; a released or expired one is free.
     *
     * @throws ApiException
     */
    public function reserve(User $owner, string $requestId, ?string $idempotencyKey = null): QuestionReservation
    {
        return DB::transaction(function () use ($owner, $requestId, $idempotencyKey): QuestionReservation {
            $lockedOwner = User::query()
                ->whereKey($owner->getKey())
                ->lockForUpdate()
                ->firstOrFail();

            $questions = DB::table('assistant_questions')->where('owner_id', $lockedOwner->getKey());

            (clone $questions)->where('reserved_until', '<=', now())->delete();

            if ($idempotencyKey !== null && (clone $questions)->where('idempotency_key', $idempotencyKey)->exists()) {
                throw new ApiException(
                    'question_already_sent',
                    'This question was already sent. Reload the page to see its answer.',
                    409,
                );
            }

            $this->ensureAvailable($lockedOwner);

            $id    = (string) Str::uuid();
            $until = now()->addSeconds(self::LEASE_SECONDS);

            DB::table('assistant_questions')->insert([
                'id'              => $id,
                'owner_id'        => $lockedOwner->getKey(),
                'request_id'      => $requestId,
                'idempotency_key' => $idempotencyKey,
                'reserved_until'  => $until,
                'created_at'      => now(),
            ]);

            return new QuestionReservation($id, $until);
        });
    }

    /** Both must hold, so a copied setting never lifts quotas on a real server. */
    private function sandbox(): bool
    {
        return app()->environment('local') && config('services.ai.sandbox') === true;
    }

    /** Completed questions and unexpired reservations in the current period. */
    private function used(User $owner): int
    {
        $periodStart = $owner->effectivePlan()->isPaid()
            ? ($owner->planSubscription()->current_period_start ?? Carbon::now('UTC')->startOfMonth())
            : Carbon::now('UTC')->startOfMonth();

        return DB::table('assistant_questions')
            ->where('owner_id', $owner->getKey())
            ->where('created_at', '>=', $periodStart)
            ->where(static fn (Builder $query): Builder => $query
                ->whereNull('reserved_until')
                ->orWhere('reserved_until', '>', now()))
            ->count();
    }
}
