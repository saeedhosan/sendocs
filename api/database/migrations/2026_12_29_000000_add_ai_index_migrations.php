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
            $table->string('index_version', 200)->nullable();
        });

        Schema::create('document_reembeddings', function (Blueprint $table): void {
            $table->uuid('document_id');
            $table->foreign('document_id')->references('id')->on('documents')->cascadeOnDelete();
            $table->string('index_version', 200);
            $table->string('status', 20);
            $table->smallInteger('attempts')->default(0);
            $table->integer('generation')->nullable();
            $table->timestampTz('lease_until')->nullable();
            $table->string('error_code', 50)->nullable();
            $table->timestampTz('updated_at');

            $table->primary(['document_id', 'index_version']);
            $table->index(['index_version', 'status']);
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('document_reembeddings');

        Schema::table('document_ingestions', function (Blueprint $table): void {
            $table->dropColumn('index_version');
        });
    }
};
