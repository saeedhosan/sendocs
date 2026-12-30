<?php

declare(strict_types=1);

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::table('document_ingestions', function (Blueprint $table): void {
            $table->timestampTz('next_attempt_at')->nullable();
            $table->index('status');
        });
    }

    public function down(): void
    {
        Schema::table('document_ingestions', function (Blueprint $table): void {
            $table->dropIndex(['status']);
            $table->dropColumn('next_attempt_at');
        });
    }
};
