<?php

declare(strict_types=1);

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::create('deleted_accounts', function (Blueprint $table): void {
            // The old user id. No foreign key: the user row is gone.
            $table->uuid('id')->primary();
            $table->string('name', 120);
            $table->string('email', 254)->index();
            $table->unsignedInteger('free_requests_used');
            $table->timestampTz('deleted_at')->index();
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('deleted_accounts');
    }
};
