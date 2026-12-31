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
        Schema::table('document_requests', function (Blueprint $table): void {
            $table->timestampTz('first_opened_at')->nullable();
        });

        // Nobody recorded whether earlier links were opened, so they count as
        // opened and their names stay as the client may have seen them.
        DB::table('document_requests')->update(['first_opened_at' => DB::raw('created_at')]);
    }

    public function down(): void
    {
        Schema::table('document_requests', function (Blueprint $table): void {
            $table->dropColumn('first_opened_at');
        });
    }
};
