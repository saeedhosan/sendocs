<?php

declare(strict_types=1);

namespace App\Billing\Controllers;

use App\Billing\Services\PlanChangeAnnouncer;
use App\Exceptions\ApiException;
use App\Models\Subscription;
use App\Models\User;
use Illuminate\Http\Request;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\DB;
use Laravel\Cashier\Cashier;
use Laravel\Cashier\Http\Controllers\WebhookController;
use Stripe\Exception\SignatureVerificationException;
use Stripe\Webhook;
use Symfony\Component\HttpFoundation\Response;
use UnexpectedValueException;

/**
 * Cashier's webhook handler, plus what Sendocs adds on top: subscriptions
 * read back from Stripe, the billing period that resets the paid request
 * counter, and the emails about plan changes. The signature is verified before anything in the payload is used.
 */
final class StripeWebhookController extends WebhookController
{
    /**
     * Cashier adds its own signature middleware here, but only when a secret
     * is set and answering 403. Verification happens in handleWebhook instead,
     * so a missing secret refuses every event.
     */
    public function __construct(
        private readonly PlanChangeAnnouncer $announcer,
    ) {}

    public function handleWebhook(Request $request): Response
    {
        $secret = config('cashier.webhook.secret');

        if (! is_string($secret) || $secret === '') {
            throw new ApiException('billing_unavailable', 'Billing webhooks are not configured.', 503);
        }

        try {
            Webhook::constructEvent(
                $request->getContent(),
                (string) $request->header('Stripe-Signature', ''),
                $secret,
                (int) config('cashier.webhook.tolerance', Webhook::DEFAULT_TOLERANCE),
            );
        } catch (SignatureVerificationException|UnexpectedValueException $exception) {
            throw new ApiException(
                'invalid_signature',
                'The webhook signature is not valid.',
                400,
                previous: $exception,
            );
        }

        return parent::handleWebhook($request);
    }

    /** @param  array<string, mixed>  $payload */
    protected function handleCustomerSubscriptionCreated(array $payload): Response
    {
        $payload  = $this->withCurrentSubscription($payload);
        $response = parent::handleCustomerSubscriptionCreated($payload);

        // Cashier's create handler ignores cancellation, and a late creation
        // event can find the subscription already cancelled at Stripe, so the
        // current state is applied with the update handler as well.
        parent::handleCustomerSubscriptionUpdated($payload);

        $this->syncBillingPeriod($payload);
        $this->announcer->announce($this->objectId($payload));

        return $response;
    }

    /** @param  array<string, mixed>  $payload */
    protected function handleCustomerSubscriptionUpdated(array $payload): Response
    {
        $payload = $this->withCurrentSubscription($payload);

        parent::handleCustomerSubscriptionUpdated($payload);

        $this->syncBillingPeriod($payload);
        $this->announcer->announce($this->objectId($payload));

        return $this->successMethod();
    }

    /** @param  array<string, mixed>  $payload */
    protected function handleCustomerSubscriptionDeleted(array $payload): Response
    {
        $response = parent::handleCustomerSubscriptionDeleted($this->withCurrentSubscription($payload));

        $this->announcer->announce($this->objectId($payload));

        return $response;
    }

    /**
     * Events can arrive late or out of order, so the subscription in the
     * event is replaced with Stripe's current one before Cashier applies it.
     * A delayed "active" event for a cancelled subscription then applies the
     * cancellation instead.
     *
     * @param  array<string, mixed>  $payload
     * @return array<string, mixed>
     */
    private function withCurrentSubscription(array $payload): array
    {
        $payload['data']['object'] = Cashier::stripe()->subscriptions->retrieve($this->objectId($payload))->toArray();

        return $payload;
    }

    /**
     * Each paid period starts with an unused request counter. Only a newer
     * period moves the counter, so a late or repeated event cannot reset it.
     *
     * @param  array<string, mixed>  $payload
     */
    private function syncBillingPeriod(array $payload): void
    {
        /** @var array<string, mixed> $object */
        $object = $payload['data']['object']  ?? [];
        $item   = $object['items']['data'][0] ?? null;

        if (! is_array($item) || ! isset($item['current_period_start'], $item['current_period_end'], $object['id'])) {
            return;
        }

        $start = Carbon::createFromTimestamp((int) $item['current_period_start']);
        $end   = Carbon::createFromTimestamp((int) $item['current_period_end']);

        DB::transaction(function () use ($object, $start, $end): void {
            $subscription = Subscription::query()->where('stripe_id', $object['id'])->first();

            if (! $subscription instanceof Subscription) {
                return;
            }

            // Lock order matches request creation: owner first, then subscription.
            User::query()->whereKey($subscription->user_id)->lockForUpdate()->first();
            $subscription = Subscription::query()->whereKey($subscription->getKey())->lockForUpdate()->firstOrFail();

            $current = $subscription->current_period_start;

            if ($current !== null && $start->lessThanOrEqualTo($current)) {
                return;
            }

            $subscription->forceFill([
                'current_period_start' => $start,
                'current_period_end'   => $end,
                'requests_used'        => $current === null ? $subscription->requests_used : 0,
            ])->save();
        });
    }

    /** @param  array<string, mixed>  $payload */
    private function objectId(array $payload): string
    {
        $id = $payload['data']['object']['id'] ?? null;

        if (! is_string($id) || $id === '') {
            throw new UnexpectedValueException('The webhook event has no object id.');
        }

        return $id;
    }
}
