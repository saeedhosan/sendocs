<?php

declare(strict_types=1);

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

/**
 * Which file an owner lets which AI app read, and the questions still waiting
 * for an answer. Both go with the owner, the app, or the document.
 */
return new class extends Migration
{
    public function up(): void
    {
        Schema::create('mcp_file_permissions', function (Blueprint $table): void {
            $this->subject($table);
            $table->timestampTz('created_at');

            $table->unique(['owner_id', 'client_id', 'document_id']);
        });

        Schema::create('mcp_file_questions', function (Blueprint $table): void {
            $this->subject($table);
            $table->timestampTz('expires_at');

            $table->index(['owner_id', 'client_id']);
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('mcp_file_questions');
        Schema::dropIfExists('mcp_file_permissions');
    }

    private function subject(Blueprint $table): void
    {
        $table->uuid('id')->primary();
        $table->foreignUuid('owner_id')->constrained('users')->cascadeOnDelete();
        $table->foreignUuid('client_id')->index()->constrained('oauth_clients')->cascadeOnDelete();
        $table->foreignUuid('document_id')->index()->constrained('documents')->cascadeOnDelete();
        $table->char('sha256', 64);
    }
};
