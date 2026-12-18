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
        Schema::create('billing_webhook_events', function (Blueprint $table): void {
            $table->uuid('id')->primary();
            $table->string('provider', 20);
            $table->string('provider_event_id');
            $table->string('event_type', 100);
            $table->string('status', 20)->default('pending');
            $table->unsignedInteger('attempt_count')->default(0);
            $table->timestampTz('last_attempt_at')->nullable();
            $table->timestampTz('next_retry_at')->nullable();
            $table->timestampTz('processed_at')->nullable();
            $table->text('last_error')->nullable();
            $table->timestampsTz();

            $table->unique(['provider', 'provider_event_id']);
            $table->index(['status', 'next_retry_at']);
        });

        if (Schema::getConnection()->getDriverName() === 'pgsql') {
            DB::statement(
                "ALTER TABLE billing_webhook_events ADD CONSTRAINT billing_webhook_events_status_check CHECK (status IN ('pending', 'processing', 'processed', 'failed'))"
            );
            DB::statement(
                'ALTER TABLE billing_webhook_events ADD CONSTRAINT billing_webhook_events_attempt_count_check CHECK (attempt_count >= 0)'
            );
        }
    }

    public function down(): void
    {
        Schema::dropIfExists('billing_webhook_events');
    }
};
