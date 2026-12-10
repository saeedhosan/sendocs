<?php

declare(strict_types=1);

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;
use Illuminate\Support\Str;

return new class extends Migration
{
    /**
     * Free creations granted before this migration; spent usage carries over.
     */
    private const int LEGACY_FREE_REQUEST_QUOTA = 10;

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

        Schema::table('users', function (Blueprint $table): void {
            $table->unsignedInteger('free_requests_used')->default(0);
        });

        DB::table('users')->update([
            'free_requests_used' => DB::raw(
                'CASE WHEN remaining_request_quota >= '.self::LEGACY_FREE_REQUEST_QUOTA
                .' THEN 0 ELSE '.self::LEGACY_FREE_REQUEST_QUOTA.' - remaining_request_quota END'
            ),
        ]);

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
            DB::statement('ALTER TABLE users DROP CONSTRAINT users_remaining_request_quota_check');
            DB::statement('ALTER TABLE users ADD CONSTRAINT users_free_requests_used_check CHECK (free_requests_used >= 0)');
            DB::statement(
                "ALTER TABLE subscriptions ADD CONSTRAINT subscriptions_status_check CHECK (status IN ('free', 'active', 'past_due', 'canceling', 'disputed'))"
            );
            DB::statement('ALTER TABLE subscriptions ADD CONSTRAINT subscriptions_requests_used_check CHECK (requests_used >= 0)');
            DB::statement('ALTER TABLE subscriptions ADD CONSTRAINT subscriptions_retry_count_check CHECK (retry_count >= 0)');

            // Max allows 20 items per request; the plan limit is enforced on create.
            DB::statement('ALTER TABLE request_items DROP CONSTRAINT request_items_position_check');
            DB::statement(
                'ALTER TABLE request_items ADD CONSTRAINT request_items_position_check CHECK (position BETWEEN 1 AND 20)'
            );
        }

        Schema::table('users', function (Blueprint $table): void {
            $table->dropColumn('remaining_request_quota');
        });
    }

    public function down(): void
    {
        Schema::table('users', function (Blueprint $table): void {
            $table->unsignedInteger('remaining_request_quota')->default(self::LEGACY_FREE_REQUEST_QUOTA);
        });

        DB::table('users')->update([
            'remaining_request_quota' => DB::raw(
                'CASE WHEN free_requests_used >= '.self::LEGACY_FREE_REQUEST_QUOTA
                .' THEN 0 ELSE '.self::LEGACY_FREE_REQUEST_QUOTA.' - free_requests_used END'
            ),
        ]);

        if (Schema::getConnection()->getDriverName() === 'pgsql') {
            DB::statement('ALTER TABLE users DROP CONSTRAINT users_free_requests_used_check');
            DB::statement(
                'ALTER TABLE users ADD CONSTRAINT users_remaining_request_quota_check CHECK (remaining_request_quota >= 0)'
            );
            DB::statement('ALTER TABLE request_items DROP CONSTRAINT request_items_position_check');
            DB::statement(
                'ALTER TABLE request_items ADD CONSTRAINT request_items_position_check CHECK (position BETWEEN 1 AND 5) NOT VALID'
            );
        }

        Schema::table('users', function (Blueprint $table): void {
            $table->dropColumn('free_requests_used');
        });

        Schema::dropIfExists('subscriptions');
    }
};
