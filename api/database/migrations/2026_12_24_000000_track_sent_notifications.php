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
            $table->timestampTz('completion_notified_at')->nullable();
        });

        Schema::table('subscriptions', function (Blueprint $table): void {
            $table->string('announced_price')->nullable();
            $table->timestampTz('announced_ends_at')->nullable();
        });

        // Running subscriptions count as announced, so the next renewal event
        // does not email their owners about a plan they already have.
        DB::table('subscriptions')
            ->whereIn('stripe_status', ['active', 'past_due', 'trialing'])
            ->where(static fn ($query) => $query->whereNull('ends_at')->orWhere('ends_at', '>', now()))
            ->update([
                'announced_price'   => DB::raw('stripe_price'),
                'announced_ends_at' => DB::raw('ends_at'),
            ]);
    }

    public function down(): void
    {
        Schema::table('subscriptions', function (Blueprint $table): void {
            $table->dropColumn(['announced_price', 'announced_ends_at']);
        });

        Schema::table('document_requests', function (Blueprint $table): void {
            $table->dropColumn('completion_notified_at');
        });
    }
};
