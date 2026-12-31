<?php

declare(strict_types=1);

namespace App\Console\Commands;

use App\Auth\Actions\DeleteAccount;
use App\Models\Subscription;
use App\Models\User;
use Database\Seeders\DatabaseSeeder;
use Database\Seeders\UserSeeder;
use Illuminate\Console\Command;
use Illuminate\Database\Eloquent\Builder;
use Illuminate\Support\Facades\DB;

final class ResetDemoAccount extends Command
{
    protected $signature = 'demo:reset';

    protected $description = 'Restore the shared demo account to its sample data';

    public function handle(DeleteAccount $deleteAccount): int
    {
        $this->cancelSubscriptions();

        // One transaction, so a failed seed keeps the old demo account.
        DB::transaction(function () use ($deleteAccount): void {
            $user = User::query()
                ->where('email', UserSeeder::DEMO_EMAIL)
                ->lockForUpdate()
                ->first();

            if ($user instanceof User) {
                $deleteAccount->erase($user);
            }

            $this->callSilently('db:seed', ['--class' => DatabaseSeeder::class, '--force' => true]);
        });

        $this->info('The demo account was reset.');

        return self::SUCCESS;
    }

    /**
     * Stop any plan a tester started, so Stripe does not keep billing for an
     * account that no longer exists.
     */
    private function cancelSubscriptions(): void
    {
        Subscription::query()
            ->whereRelation('user', 'email', UserSeeder::DEMO_EMAIL)
            ->where(static fn (Builder $query): Builder => $query->whereNull('ends_at')->orWhere('ends_at', '>', now()))
            ->get()
            ->each(static fn (Subscription $subscription) => $subscription->cancelNow());
    }
}
