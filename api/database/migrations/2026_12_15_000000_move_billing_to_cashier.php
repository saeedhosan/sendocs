<?php

declare(strict_types=1);

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

/**
 * Replaces the hand-built billing tables with Laravel Cashier's schema
 * (TD-010). The plan is no longer stored on the user: it is derived from the
 * owner's Cashier subscription. Sendocs keeps three columns of its own on that
 * subscription: the paid request counter, the billing period it counts, and a
 * dispute flag.
 */
return new class extends Migration
{
    public function up(): void
    {
        // Paid billing never went live, so every legacy record is Free. Refuse
        // rather than drop a paid record if that ever stops being true.
        $paid = DB::table('subscriptions')->where('status', '!=', 'free')->count();

        if ($paid > 0) {
            throw new RuntimeException("{$paid} paid subscription records exist; migrate them to Cashier by hand first.");
        }

        Schema::dropIfExists('billing_webhook_events');
        Schema::dropIfExists('subscriptions');

        Schema::table('users', function (Blueprint $table): void {
            $table->dropColumn('plan');
        });

        Schema::table('users', function (Blueprint $table): void {
            $table->string('stripe_id')->nullable()->index();
            $table->string('pm_type')->nullable();
            $table->string('pm_last_four', 4)->nullable();
            $table->timestampTz('trial_ends_at')->nullable();
        });

        Schema::create('subscriptions', function (Blueprint $table): void {
            $table->id();
            $table->foreignUuid('user_id')->constrained()->cascadeOnDelete();
            $table->string('type');
            $table->string('stripe_id')->unique();
            $table->string('stripe_status');
            $table->string('stripe_price')->nullable();
            $table->integer('quantity')->nullable();
            $table->timestampTz('trial_ends_at')->nullable();
            $table->timestampTz('ends_at')->nullable();
            // Sendocs columns: paid usage per billing period, and dispute suspension.
            $table->unsignedInteger('requests_used')->default(0);
            $table->timestampTz('current_period_start')->nullable();
            $table->timestampTz('current_period_end')->nullable();
            $table->timestampTz('disputed_at')->nullable();
            $table->timestampsTz();

            $table->index(['user_id', 'stripe_status']);
        });

        Schema::create('subscription_items', function (Blueprint $table): void {
            $table->id();
            $table->foreignId('subscription_id')->constrained()->cascadeOnDelete();
            $table->string('stripe_id')->unique();
            $table->string('stripe_product');
            $table->string('stripe_price');
            $table->string('meter_id')->nullable();
            $table->integer('quantity')->nullable();
            $table->string('meter_event_name')->nullable();
            $table->timestampsTz();

            $table->index(['subscription_id', 'stripe_price']);
        });

        if (Schema::getConnection()->getDriverName() === 'pgsql') {
            DB::statement('ALTER TABLE subscriptions ADD CONSTRAINT subscriptions_requests_used_check CHECK (requests_used >= 0)');
        }
    }

    public function down(): void
    {
        Schema::dropIfExists('subscription_items');
        Schema::dropIfExists('subscriptions');

        Schema::table('users', function (Blueprint $table): void {
            $table->dropIndex(['stripe_id']);
            $table->dropColumn(['stripe_id', 'pm_type', 'pm_last_four', 'trial_ends_at']);
        });

        Schema::table('users', function (Blueprint $table): void {
            $table->enum('plan', ['free', 'pro', 'max'])->default('free');
        });

        (require __DIR__.'/2026_12_13_000000_create_subscriptions_table.php')->up();
        (require __DIR__.'/2026_12_14_000000_create_billing_webhook_events_table.php')->up();
    }
};
