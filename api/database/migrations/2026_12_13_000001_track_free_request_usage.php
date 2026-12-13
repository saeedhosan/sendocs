<?php

declare(strict_types=1);

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    /**
     * Free creations granted before this migration; spent usage carries over.
     */
    private const int LEGACY_FREE_REQUEST_QUOTA = 10;

    public function up(): void
    {
        Schema::table('users', function (Blueprint $table): void {
            $table->unsignedInteger('free_requests_used')->default(0);
        });

        DB::table('users')->update([
            'free_requests_used' => DB::raw(
                'CASE WHEN remaining_request_quota >= '.self::LEGACY_FREE_REQUEST_QUOTA
                .' THEN 0 ELSE '.self::LEGACY_FREE_REQUEST_QUOTA.' - remaining_request_quota END'
            ),
        ]);

        if (Schema::getConnection()->getDriverName() === 'pgsql') {
            DB::statement('ALTER TABLE users DROP CONSTRAINT users_remaining_request_quota_check');
            DB::statement('ALTER TABLE users ADD CONSTRAINT users_free_requests_used_check CHECK (free_requests_used >= 0)');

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
    }
};
