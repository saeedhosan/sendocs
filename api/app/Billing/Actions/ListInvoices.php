<?php

declare(strict_types=1);

namespace App\Billing\Actions;

use App\Billing\Stripe\StripeErrorBoundary;
use App\Models\User;
use Illuminate\Support\Collection;
use Laravel\Cashier\Cashier;
use Laravel\Cashier\Invoice;

/**
 * The owner's paid invoices from Stripe, newest first. Stripe's ids and links
 * stay out: a link would open the invoice for anyone who has it.
 */
final readonly class ListInvoices
{
    private const int LIMIT = 10;

    public function __construct(
        private StripeErrorBoundary $stripe,
    ) {}

    /**
     * @return list<array{number: string|null, date: string, amountPaid: string, currency: string}>
     */
    public function handle(User $owner): array
    {
        $invoices = $this->stripe->run(fn (): Collection => $owner->invoices(parameters: ['limit' => self::LIMIT]));

        return array_values($invoices->map(function (Invoice $invoice): array {
            $stripeInvoice = $invoice->asStripeInvoice();

            return [
                'number'     => $stripeInvoice->number,
                'date'       => $invoice->date()->toIso8601String(),
                'amountPaid' => Cashier::formatAmount($stripeInvoice->amount_paid, $stripeInvoice->currency),
                'currency'   => strtoupper($stripeInvoice->currency),
            ];
        })->all());
    }
}
