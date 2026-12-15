<?php

declare(strict_types=1);

namespace App\Billing\Controllers;

use App\Exceptions\ApiException;
use App\Models\Subscription;
use App\Models\User;
use Illuminate\Http\Request;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\DB;
use Laravel\Cashier\Cashier;
use Laravel\Cashier\Http\Controllers\WebhookController;
use Stripe\Charge;
use Stripe\Dispute;
use Stripe\Exception\SignatureVerificationException;
use Stripe\StripeObject;
use Stripe\Webhook;
use Symfony\Component\HttpFoundation\Response;
use UnexpectedValueException;

/**
 * Cashier's webhook handler, plus what Sendocs adds on top: the billing
 * period that resets the paid request counter, and payment disputes and
 * refunds. The signature is verified before anything in the payload is used.
 */
final class StripeWebhookController extends WebhookController
{
    /**
     * Cashier adds its own signature middleware here, but only when a secret
     * is set and answering 403. Verification happens in handleWebhook instead,
     * so a missing secret refuses every event.
     */
    public function __construct() {}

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
        $response = parent::handleCustomerSubscriptionCreated($payload);

        $this->syncBillingPeriod($payload);

        return $response;
    }

    /** @param  array<string, mixed>  $payload */
    protected function handleCustomerSubscriptionUpdated(array $payload): Response
    {
        parent::handleCustomerSubscriptionUpdated($payload);

        $this->syncBillingPeriod($payload);

        return $this->successMethod();
    }

    /** @param  array<string, mixed>  $payload */
    protected function handleChargeDisputeCreated(array $payload): Response
    {
        return $this->applyDispute($payload);
    }

    /** @param  array<string, mixed>  $payload */
    protected function handleChargeDisputeUpdated(array $payload): Response
    {
        return $this->applyDispute($payload);
    }

    /** @param  array<string, mixed>  $payload */
    protected function handleChargeDisputeClosed(array $payload): Response
    {
        return $this->applyDispute($payload);
    }

    /**
     * A full refund ends the paid plan at once. Partial refunds are goodwill
     * credits and leave the plan alone.
     *
     * @param  array<string, mixed>  $payload
     */
    protected function handleChargeRefunded(array $payload): Response
    {
        $charge = Cashier::stripe()->charges->retrieve($this->objectId($payload));

        if ($charge->refunded) {
            $this->endPaidPlan($this->customerId($charge->customer));
        }

        return $this->successMethod();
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

    /**
     * The dispute is read back from Stripe, so its status is Stripe's own
     * rather than whatever the event carried. An open dispute suspends paid
     * entitlements, a won one restores them, and a lost one ends the plan.
     *
     * @param  array<string, mixed>  $payload
     */
    private function applyDispute(array $payload): Response
    {
        $dispute  = Cashier::stripe()->disputes->retrieve($this->objectId($payload), ['expand' => ['charge']]);
        $charge   = $dispute->charge;
        $customer = $charge instanceof Charge ? $this->customerId($charge->customer) : null;

        if ($dispute->status === Dispute::STATUS_LOST) {
            $this->endPaidPlan($customer);

            return $this->successMethod();
        }

        $subscription = $this->currentSubscription($customer);

        if ($subscription instanceof Subscription) {
            $won = in_array($dispute->status, [Dispute::STATUS_WON, Dispute::STATUS_WARNING_CLOSED], true);

            $subscription->forceFill(['disputed_at' => $won ? null : ($subscription->disputed_at ?? now())])->save();
        }

        return $this->successMethod();
    }

    private function endPaidPlan(?string $customer): void
    {
        $subscription = $this->currentSubscription($customer);

        if ($subscription instanceof Subscription && ! $subscription->ended()) {
            $subscription->cancelNow();
        }
    }

    private function currentSubscription(?string $customer): ?Subscription
    {
        $owner = $customer === null ? null : Cashier::findBillable($customer);

        return $owner instanceof User ? $owner->planSubscription() : null;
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

    private function customerId(mixed $customer): ?string
    {
        if ($customer instanceof StripeObject) {
            $customer = $customer['id'] ?? null;
        }

        return is_string($customer) && $customer !== '' ? $customer : null;
    }
}
