<?php

declare(strict_types=1);

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::table('assistant_questions', function (Blueprint $table): void {
            // Null means the answer completed, as for every existing row.
            $table->timestampTz('reserved_until')->nullable();
            $table->uuid('idempotency_key')->nullable();

            $table->unique(['owner_id', 'idempotency_key']);
        });
    }

    public function down(): void
    {
        // Without the column, an open reservation would count as completed.
        DB::table('assistant_questions')->whereNotNull('reserved_until')->delete();

        Schema::table('assistant_questions', function (Blueprint $table): void {
            $table->dropUnique(['owner_id', 'idempotency_key']);
            $table->dropColumn(['reserved_until', 'idempotency_key']);
        });
    }
};
