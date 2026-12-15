<?php

declare(strict_types=1);

use App\Billing\Plan;
use App\Models\Subscription;
use App\Models\User;
use Illuminate\Support\Carbon;
use Illuminate\Testing\TestResponse;

beforeEach(function (): void {
    $this->owner = User::factory()->create();
    $this->owner->forceFill(['stripe_id' => 'cus_1'])->save();
});

function postSignedWebhook(string $payload, string $signature): TestResponse
{
    return test()->call('POST', '/api/v1/billing/webhooks/stripe', server: [
        'CONTENT_TYPE'          => 'application/json',
        'HTTP_ACCEPT'           => 'application/json',
        'HTTP_STRIPE_SIGNATURE' => $signature,
    ], content: $payload);
}

describe('signature', function (): void {
    test('rejects a missing, forged, or stale signature', function (string $case): void {
        [$payload, $signature] = match ($case) {
            'forged' => signedStripeEvent('customer.subscription.created', stripeSubscriptionObject('sub_1', 'cus_1'), secret: 'whsec_guess'),
            'stale'  => signedStripeEvent('customer.subscription.created', stripeSubscriptionObject('sub_1', 'cus_1'), timestamp: time() - 600),
            default  => [signedStripeEvent('customer.subscription.created', stripeSubscriptionObject('sub_1', 'cus_1'))[0], ''],
        };

        postSignedWebhook($payload, $signature)
            ->assertStatus(400)
            ->assertJsonPath('error.code', 'invalid_signature');

        expect(Subscription::query()->count())->toBe(0);
    })->with(['missing', 'forged', 'stale']);

    test('returns 503 while the webhook secret is not configured', function (): void {
        [$payload, $signature] = signedStripeEvent('customer.subscription.created', stripeSubscriptionObject('sub_1', 'cus_1'));
        config(['cashier.webhook.secret' => null]);

        postSignedWebhook($payload, $signature)
            ->assertStatus(503)
            ->assertJsonPath('error.code', 'billing_unavailable');

        expect(Subscription::query()->count())->toBe(0);
    });

    test('acknowledges an event type it does not handle', function (): void {
        postStripeEvent('product.created', ['id' => 'prod_1', 'object' => 'product'])->assertOk();
    });
});

describe('subscriptions', function (): void {
    test('a completed checkout applies the paid plan and billing period', function (): void {
        $start = now()->subHour()->startOfSecond();

        postStripeEvent('customer.subscription.created', stripeSubscriptionObject('sub_1', 'cus_1', 'price_max', periodStart: $start->getTimestamp()))
            ->assertOk();

        $subscription = $this->owner->fresh()->planSubscription();

        expect($subscription->stripe_id)->toBe('sub_1')
            ->and($subscription->type)->toBe('default')
            ->and($subscription->requests_used)->toBe(0)
            ->and($subscription->current_period_start->equalTo($start))->toBeTrue()
            ->and($subscription->current_period_end->equalTo($start->copy()->addDays(30)))->toBeTrue()
            ->and($this->owner->fresh()->effectivePlan())->toBe(Plan::Max);
    });

    test('a repeated delivery is applied once', function (): void {
        $object = stripeSubscriptionObject('sub_1', 'cus_1');

        postStripeEvent('customer.subscription.created', $object)->assertOk();
        Subscription::query()->update(['requests_used' => 4]);
        postStripeEvent('customer.subscription.created', $object)->assertOk();
        postStripeEvent('customer.subscription.updated', $object)->assertOk();

        expect(Subscription::query()->count())->toBe(1)
            ->and(Subscription::query()->sole()->requests_used)->toBe(4);
    });

    test('a renewal resets paid usage and a plan change keeps it', function (): void {
        $start        = now()->subDays(40)->startOfSecond();
        $subscription = subscribe($this->owner, Plan::Pro, ['stripe_id' => 'sub_1', 'requests_used' => 9, 'current_period_start' => $start]);

        // An upgrade inside the period keeps the counter.
        postStripeEvent('customer.subscription.updated', stripeSubscriptionObject('sub_1', 'cus_1', 'price_max', periodStart: $start->getTimestamp()))
            ->assertOk();

        expect($subscription->fresh()->requests_used)->toBe(9)
            ->and($this->owner->fresh()->effectivePlan())->toBe(Plan::Max);

        // A new period starts with an unused counter.
        $renewal = $start->copy()->addDays(30);
        postStripeEvent('customer.subscription.updated', stripeSubscriptionObject('sub_1', 'cus_1', 'price_max', periodStart: $renewal->getTimestamp()))
            ->assertOk();

        expect($subscription->fresh()->requests_used)->toBe(0)
            ->and($subscription->fresh()->current_period_start->equalTo($renewal))->toBeTrue();

        // A late event about the earlier period changes nothing.
        Subscription::query()->update(['requests_used' => 3]);
        postStripeEvent('customer.subscription.updated', stripeSubscriptionObject('sub_1', 'cus_1', 'price_max', periodStart: $start->getTimestamp()))
            ->assertOk();

        expect($subscription->fresh()->requests_used)->toBe(3)
            ->and($subscription->fresh()->current_period_start->equalTo($renewal))->toBeTrue();
    });

    test('a failed renewal keeps the paid plan while Stripe retries', function (): void {
        subscribe($this->owner, Plan::Pro, ['stripe_id' => 'sub_1']);

        postStripeEvent('customer.subscription.updated', stripeSubscriptionObject('sub_1', 'cus_1', overrides: ['status' => 'past_due']))
            ->assertOk();

        expect($this->owner->fresh()->planSubscription()->pastDue())->toBeTrue()
            ->and($this->owner->fresh()->effectivePlan())->toBe(Plan::Pro);
    });

    test('a scheduled cancellation keeps paid access until the period ends', function (): void {
        $periodEnd = now()->addDays(10)->startOfSecond();
        subscribe($this->owner, Plan::Pro, ['stripe_id' => 'sub_1']);
        fakeStripe()->on('GET /v1/subscription_items/*', ['id' => 'si_1', 'object' => 'subscription_item', 'current_period_end' => $periodEnd->getTimestamp()]);

        postStripeEvent('customer.subscription.updated', stripeSubscriptionObject('sub_1', 'cus_1', overrides: ['cancel_at_period_end' => true]))
            ->assertOk();

        $subscription = $this->owner->fresh()->planSubscription();

        expect($subscription->onGracePeriod())->toBeTrue()
            ->and($subscription->ends_at->equalTo($periodEnd))->toBeTrue()
            ->and($this->owner->fresh()->effectivePlan())->toBe(Plan::Pro);
    });

    test('an ended subscription moves the owner to Free and keeps the customer', function (): void {
        subscribe($this->owner, Plan::Max, ['stripe_id' => 'sub_1']);

        postStripeEvent('customer.subscription.deleted', stripeSubscriptionObject('sub_1', 'cus_1', 'price_max', ['status' => 'canceled']))
            ->assertOk();

        expect($this->owner->fresh()->planSubscription()->ended())->toBeTrue()
            ->and($this->owner->fresh()->effectivePlan())->toBe(Plan::Free)
            ->and($this->owner->fresh()->stripe_id)->toBe('cus_1');
    });

    test('an older subscription ending does not end the current one', function (): void {
        subscribe($this->owner, Plan::Pro, ['stripe_id' => 'sub_old', 'stripe_status' => 'canceled', 'ends_at' => now()->subMonth(), 'created_at' => now()->subMonths(2)]);
        subscribe($this->owner, Plan::Max, ['stripe_id' => 'sub_new']);

        postStripeEvent('customer.subscription.deleted', stripeSubscriptionObject('sub_old', 'cus_1', overrides: ['status' => 'canceled']))
            ->assertOk();

        expect($this->owner->fresh()->effectivePlan())->toBe(Plan::Max);
    });

    test('an unpaid checkout grants nothing', function (): void {
        postStripeEvent('customer.subscription.created', stripeSubscriptionObject('sub_1', 'cus_1', overrides: ['status' => 'incomplete']))
            ->assertOk();

        expect($this->owner->fresh()->effectivePlan())->toBe(Plan::Free);

        postStripeEvent('customer.subscription.updated', stripeSubscriptionObject('sub_1', 'cus_1', overrides: ['status' => 'incomplete_expired']))
            ->assertOk();

        expect(Subscription::query()->count())->toBe(0);
    });

    test('an unknown price grants nothing', function (): void {
        postStripeEvent('customer.subscription.created', stripeSubscriptionObject('sub_1', 'cus_1', 'price_unknown'))->assertOk();

        expect($this->owner->fresh()->effectivePlan())->toBe(Plan::Free);
    });

    test('an event for no known customer changes nothing', function (): void {
        postStripeEvent('customer.subscription.created', stripeSubscriptionObject('sub_1', 'cus_unknown'))->assertOk();

        expect(Subscription::query()->count())->toBe(0);
    });
});

describe('disputes and refunds', function (): void {
    /**
     * Stripe's answer when a dispute is read back.
     */
    function stubDispute(string $status, string $customer = 'cus_1'): void
    {
        fakeStripe()->on('GET /v1/disputes/dp_1', [
            'id'     => 'dp_1',
            'object' => 'dispute',
            'status' => $status,
            'charge' => ['id' => 'ch_1', 'object' => 'charge', 'customer' => $customer],
        ]);
    }

    beforeEach(function (): void {
        $this->subscription = subscribe($this->owner, Plan::Max, ['stripe_id' => 'sub_1', 'requests_used' => 7]);
    });

    test('an open dispute suspends paid entitlements and keeps the plan', function (): void {
        stubDispute('needs_response');

        // The event says won, but Stripe's own record decides.
        postStripeEvent('charge.dispute.created', ['id' => 'dp_1', 'object' => 'dispute', 'status' => 'won'])->assertOk();

        expect($this->subscription->fresh()->isDisputed())->toBeTrue()
            ->and($this->owner->fresh()->effectivePlan())->toBe(Plan::Free)
            ->and($this->owner->fresh()->subscribedPlan())->toBe(Plan::Max)
            ->and(fakeStripe()->sent('GET /v1/disputes/dp_1')[0])->toBe(['expand' => ['charge']]);
    });

    test('a later dispute update keeps the original suspension time', function (): void {
        $since = Carbon::parse('2027-01-01T00:00:00Z');
        $this->subscription->forceFill(['disputed_at' => $since])->save();
        stubDispute('under_review');

        postStripeEvent('charge.dispute.updated', ['id' => 'dp_1', 'object' => 'dispute'])->assertOk();

        expect($this->subscription->fresh()->disputed_at->equalTo($since))->toBeTrue();
    });

    test('a won dispute restores paid entitlements and usage', function (string $status): void {
        $this->subscription->forceFill(['disputed_at' => now()])->save();
        stubDispute($status);

        postStripeEvent('charge.dispute.closed', ['id' => 'dp_1', 'object' => 'dispute'])->assertOk();

        expect($this->subscription->fresh()->isDisputed())->toBeFalse()
            ->and($this->subscription->fresh()->requests_used)->toBe(7)
            ->and($this->owner->fresh()->effectivePlan())->toBe(Plan::Max);
    })->with(['won', 'warning_closed']);

    test('a lost dispute ends the subscription at once', function (): void {
        stubDispute('lost');
        fakeStripe()->on('DELETE /v1/subscriptions/sub_1', stripeSubscriptionObject('sub_1', 'cus_1', overrides: ['status' => 'canceled']));

        postStripeEvent('charge.dispute.closed', ['id' => 'dp_1', 'object' => 'dispute'])->assertOk();

        expect(fakeStripe()->sent('DELETE /v1/subscriptions/sub_1'))->toHaveCount(1)
            ->and($this->subscription->fresh()->ended())->toBeTrue()
            ->and($this->owner->fresh()->effectivePlan())->toBe(Plan::Free);
    });

    test('a full refund ends the subscription and a partial one does not', function (): void {
        fakeStripe()
            ->on('GET /v1/charges/ch_1', ['id' => 'ch_1', 'object' => 'charge', 'customer' => 'cus_1', 'refunded' => false])
            ->on('GET /v1/charges/ch_1', ['id' => 'ch_1', 'object' => 'charge', 'customer' => 'cus_1', 'refunded' => true])
            ->on('DELETE /v1/subscriptions/sub_1', stripeSubscriptionObject('sub_1', 'cus_1', overrides: ['status' => 'canceled']));

        postStripeEvent('charge.refunded', ['id' => 'ch_1', 'object' => 'charge'])->assertOk();

        expect($this->owner->fresh()->effectivePlan())->toBe(Plan::Max);

        postStripeEvent('charge.refunded', ['id' => 'ch_1', 'object' => 'charge'])->assertOk();

        expect($this->subscription->fresh()->ended())->toBeTrue()
            ->and($this->owner->fresh()->effectivePlan())->toBe(Plan::Free);
    });

    test('an already ended subscription is not cancelled again', function (): void {
        $this->subscription->forceFill(['stripe_status' => 'canceled', 'ends_at' => now()->subDay()])->save();
        stubDispute('lost');

        postStripeEvent('charge.dispute.closed', ['id' => 'dp_1', 'object' => 'dispute'])->assertOk();

        expect(fakeStripe()->sent('DELETE /v1/subscriptions/*'))->toBe([]);
    });

    test('a dispute for an unknown customer, or a Free owner, changes nothing', function (): void {
        stubDispute('needs_response', 'cus_unknown');

        postStripeEvent('charge.dispute.created', ['id' => 'dp_1', 'object' => 'dispute'])->assertOk();

        $free = User::factory()->create();
        $free->forceFill(['stripe_id' => 'cus_free'])->save();
        fakeStripe()->forget('GET /v1/disputes/dp_1');
        stubDispute('needs_response', 'cus_free');

        postStripeEvent('charge.dispute.created', ['id' => 'dp_1', 'object' => 'dispute'])->assertOk();

        expect($this->subscription->fresh()->isDisputed())->toBeFalse()
            ->and($free->fresh()->effectivePlan())->toBe(Plan::Free);
    });
});
