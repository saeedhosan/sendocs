<?php

declare(strict_types=1);

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;
use Illuminate\Support\Str;

return new class extends Migration
{
    public function up(): void
    {
        Schema::create('subscriptions', function (Blueprint $table): void {
            $table->uuid('id')->primary();
            $table->foreignUuid('user_id')->unique()->constrained()->cascadeOnDelete();
            $table->string('provider', 20)->nullable();
            $table->string('provider_customer_id')->nullable();
            $table->string('provider_subscription_id')->nullable();
            $table->string('status', 20)->default('free');
            $table->unsignedInteger('requests_used')->default(0);
            $table->timestampTz('current_period_start')->nullable();
            $table->timestampTz('current_period_end')->nullable();
            $table->boolean('cancel_at_period_end')->default(false);
            $table->unsignedInteger('retry_count')->default(0);
            $table->timestampTz('grace_period_ends_at')->nullable();
            $table->timestampsTz();

            $table->unique(['provider', 'provider_customer_id']);
            $table->unique(['provider', 'provider_subscription_id']);
        });

        // One current subscription-state record is kept for every user.
        DB::table('users')->select('id')->orderBy('id')->chunk(500, function ($users): void {
            $now = now();

            DB::table('subscriptions')->insert($users->map(static fn (object $user): array => [
                'id'         => (string) Str::uuid7(),
                'user_id'    => $user->id,
                'status'     => 'free',
                'created_at' => $now,
                'updated_at' => $now,
            ])->all());
        });

        if (Schema::getConnection()->getDriverName() === 'pgsql') {
            DB::statement(
                "ALTER TABLE subscriptions ADD CONSTRAINT subscriptions_status_check CHECK (status IN ('free', 'active', 'past_due', 'canceling', 'disputed'))"
            );
            DB::statement('ALTER TABLE subscriptions ADD CONSTRAINT subscriptions_requests_used_check CHECK (requests_used >= 0)');
            DB::statement('ALTER TABLE subscriptions ADD CONSTRAINT subscriptions_retry_count_check CHECK (retry_count >= 0)');
        }
    }

    public function down(): void
    {
        Schema::dropIfExists('subscriptions');
    }
};
