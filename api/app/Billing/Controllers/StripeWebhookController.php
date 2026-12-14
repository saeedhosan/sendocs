<?php

declare(strict_types=1);

namespace App\Billing\Controllers;

use App\Billing\Webhooks\RecordWebhookEvent;
use App\Exceptions\ApiException;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Stripe\Exception\SignatureVerificationException;
use Stripe\Webhook;
use UnexpectedValueException;

final class StripeWebhookController
{
    /**
     * Verify the Stripe signature before trusting anything in the payload,
     * then record the event for processing. Stripe retries non-2xx answers.
     */
    public function __invoke(Request $request, RecordWebhookEvent $record): JsonResponse
    {
        $secret = config('services.stripe.webhook_secret');

        if (! is_string($secret) || $secret === '') {
            throw new ApiException('billing_unavailable', 'Billing webhooks are not configured.', 503);
        }

        try {
            $event = Webhook::constructEvent(
                $request->getContent(),
                (string) $request->header('Stripe-Signature', ''),
                $secret,
            );
        } catch (SignatureVerificationException|UnexpectedValueException $exception) {
            throw new ApiException(
                'invalid_signature',
                'The webhook signature is not valid.',
                400,
                previous: $exception,
            );
        }

        $record->handle('stripe', (string) $event->id, (string) $event->type);

        return response()->json(['received' => true]);
    }
}
