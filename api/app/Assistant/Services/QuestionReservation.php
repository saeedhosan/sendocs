<?php

declare(strict_types=1);

namespace App\Assistant\Services;

use Illuminate\Database\Query\Builder;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\DB;
use RuntimeException;

/** One question's place in the quota while its answer is in progress. */
final class QuestionReservation
{
    public function __construct(
        private readonly string $id,
        private Carbon $until,
    ) {}

    /**
     * Hold the place for a long answer, writing only once half the lease is gone.
     * It throws when the place is lost, so the answer must stop: another question
     * may already have taken it.
     */
    public function renew(): void
    {
        if (now()->addSeconds(intdiv(QuestionQuota::LEASE_SECONDS, 2))->lt($this->until)) {
            return;
        }

        $until = now()->addSeconds(QuestionQuota::LEASE_SECONDS);

        $this->ensureHeld($this->open()->update(['reserved_until' => $until]));

        $this->until = $until;
    }

    /** Count the question for good. */
    public function complete(): void
    {
        $this->ensureHeld($this->open()->update(['reserved_until' => null]));
    }

    /** Give the question back; a completed one stays counted. */
    public function release(): void
    {
        $this->open()->delete();
    }

    private function ensureHeld(int $updated): void
    {
        if ($updated !== 1) {
            throw new RuntimeException('The question reservation no longer exists.');
        }
    }

    private function open(): Builder
    {
        return DB::table('assistant_questions')->where('id', $this->id)->whereNotNull('reserved_until');
    }
}
