<?php

declare(strict_types=1);

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;
use RuntimeException;

return new class extends Migration
{
    public function up(): void
    {
        // Older outbox rows have no owner or byte count. They cannot be safely
        // attributed after their document metadata has been deleted, so require
        // cleanup to finish before enabling per-owner storage accounting.
        if (DB::table('storage_deletion_outbox')->exists()) {
            throw new RuntimeException(
                'Run storage:cleanup until storage_deletion_outbox is empty before applying this migration.',
            );
        }

        Schema::table('users', function (Blueprint $table): void {
            $table->string('plan', 20)->default('free');
            $table->unsignedInteger('remaining_request_quota')->default(10);
        });

        Schema::table('document_requests', function (Blueprint $table): void {
            $table->index(
                ['owner_id', 'revoked_at', 'expires_at'],
                'document_requests_owner_active_idx',
            );
        });

        Schema::table('storage_deletion_outbox', function (Blueprint $table): void {
            // No FK: pending cleanup must survive account deletion.
            $table->uuid('owner_id')->nullable()->index();
            $table->unsignedBigInteger('size_bytes')->default(0);
        });

        if (Schema::getConnection()->getDriverName() === 'pgsql') {
            DB::statement('ALTER TABLE request_items DROP CONSTRAINT request_items_position_check');
            DB::statement(
                'ALTER TABLE request_items ADD CONSTRAINT request_items_position_check CHECK (position BETWEEN 1 AND 5) NOT VALID'
            );
            DB::statement("ALTER TABLE users ADD CONSTRAINT users_plan_check CHECK (plan IN ('free', 'pro', 'max'))");
            DB::statement(
                'ALTER TABLE users ADD CONSTRAINT users_remaining_request_quota_check CHECK (remaining_request_quota >= 0)'
            );
        }
    }

    public function down(): void
    {
        // Preserve per-owner accounting until every pending object is removed.
        if (DB::table('storage_deletion_outbox')->exists()) {
            throw new RuntimeException(
                'Run storage:cleanup until storage_deletion_outbox is empty before rolling back this migration.',
            );
        }

        if (Schema::getConnection()->getDriverName() === 'pgsql') {
            DB::statement('ALTER TABLE users DROP CONSTRAINT users_plan_check');
            DB::statement('ALTER TABLE users DROP CONSTRAINT users_remaining_request_quota_check');
            DB::statement('ALTER TABLE request_items DROP CONSTRAINT request_items_position_check');
            DB::statement(
                'ALTER TABLE request_items ADD CONSTRAINT request_items_position_check CHECK (position BETWEEN 1 AND 10)'
            );
        }

        Schema::table('storage_deletion_outbox', function (Blueprint $table): void {
            $table->dropIndex('storage_deletion_outbox_owner_id_index');
            $table->dropColumn(['owner_id', 'size_bytes']);
        });

        Schema::table('document_requests', function (Blueprint $table): void {
            $table->dropIndex('document_requests_owner_active_idx');
        });

        Schema::table('users', function (Blueprint $table): void {
            $table->dropColumn(['plan', 'remaining_request_quota']);
        });
    }
};
