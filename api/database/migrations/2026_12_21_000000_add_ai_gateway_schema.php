<?php

declare(strict_types=1);

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::table('document_requests', function (Blueprint $table): void {
            $table->timestampTz('assistant_enabled_at')->nullable();
        });

        Schema::create('document_ingestions', function (Blueprint $table): void {
            $table->uuid('document_id')->primary();
            $table->foreign('document_id')->references('id')->on('documents')->cascadeOnDelete();
            $table->string('status', 20);
            $table->string('error_code', 50)->nullable();
            $table->smallInteger('attempts')->default(0);
            $table->integer('generation')->default(0);
            $table->timestampTz('lease_until')->nullable();
            $table->string('embedding_model', 100)->nullable();
            $table->timestampTz('updated_at');
        });

        Schema::create('assistant_questions', function (Blueprint $table): void {
            $table->uuid('id')->primary();
            $table->foreignUuid('owner_id')->constrained('users')->cascadeOnDelete();
            $table->foreignUuid('request_id')->nullable()->constrained('document_requests')->nullOnDelete();
            $table->timestampTz('created_at');

            $table->index(['owner_id', 'created_at']);
        });

        Schema::create('ai_deletion_outbox', function (Blueprint $table): void {
            $table->uuid('id')->primary();
            $table->string('scope', 20);
            $table->uuid('target_id');
            $table->smallInteger('attempts')->default(0);
            $table->timestampTz('next_attempt_at');

            $table->index('next_attempt_at');
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('ai_deletion_outbox');
        Schema::dropIfExists('assistant_questions');
        Schema::dropIfExists('document_ingestions');

        Schema::table('document_requests', function (Blueprint $table): void {
            $table->dropColumn('assistant_enabled_at');
        });
    }
};
