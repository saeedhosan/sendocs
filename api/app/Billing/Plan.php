<?php

declare(strict_types=1);

namespace App\Billing;

use App\Billing\Stripe\StripePriceCatalog;

/**
 * Plan entitlements. The values are owned by docs/subscription.md.
 */
enum Plan: string
{
    case Free = 'free';
    case Pro  = 'pro';
    case Max  = 'max';

    private const int MEGABYTE = 1024 * 1024;

    private const int GIGABYTE = 1024 * self::MEGABYTE;

    /**
     * The paid plan a Stripe price bills for, or null for an unknown price.
     */
    public static function forStripePrice(string $price): ?self
    {
        return app(StripePriceCatalog::class)->planForPrice($price);
    }

    /**
     * Request creations allowed: lifetime for Free, per billing period for paid plans.
     */
    public function requestQuota(): int
    {
        return match ($this) {
            self::Free => 5,
            self::Pro  => 25,
            self::Max  => 100,
        };
    }

    /**
     * Completed AI questions allowed in the current quota period.
     */
    public function assistantQuestionQuota(): int
    {
        return match ($this) {
            self::Free => 10,
            self::Pro  => 300,
            self::Max  => 600,
        };
    }

    public function itemsPerRequestLimit(): int
    {
        return match ($this) {
            self::Free => 5,
            self::Pro  => 10,
            self::Max  => 20,
        };
    }

    public function maxFileSizeBytes(): int
    {
        return match ($this) {
            self::Free => 10 * self::MEGABYTE,
            self::Pro  => 25 * self::MEGABYTE,
            self::Max  => 50 * self::MEGABYTE,
        };
    }

    public function storageLimitBytes(): int
    {
        return match ($this) {
            self::Free => 250 * self::MEGABYTE,
            self::Pro  => 10  * self::GIGABYTE,
            self::Max  => 50  * self::GIGABYTE,
        };
    }

    /**
     * The plan's limits as short sentences for an email.
     *
     * @return list<string>
     */
    public function limitSummary(): array
    {
        $requests = $this->isPaid()
            ? $this->requestQuota().' new requests per billing period'
            : $this->requestQuota().' requests in total';

        $questions = $this->assistantQuestionQuota().' Ask AI questions per '.($this->isPaid() ? 'billing period' : 'month');

        $storage = $this->storageLimitBytes() >= self::GIGABYTE
            ? intdiv($this->storageLimitBytes(), self::GIGABYTE).' GB'
            : intdiv($this->storageLimitBytes(), self::MEGABYTE).' MB';

        return [
            '- '.$requests,
            '- Up to '.$this->itemsPerRequestLimit().' files per request',
            '- Files up to '.intdiv($this->maxFileSizeBytes(), self::MEGABYTE).' MB each',
            '- '.$storage.' of storage',
            '- '.$questions,
        ];
    }

    /**
     * The configured Stripe price for a paid plan, or null when unset.
     */
    public function stripePrice(): ?string
    {
        if (! $this->isPaid()) {
            return null;
        }

        return app(StripePriceCatalog::class)->priceFor($this);
    }

    /**
     * Whether the plan can be bought now: it is paid, has a Stripe price,
     * and Cashier has a Stripe secret to call the API with.
     */
    public function isPurchasable(): bool
    {
        $secret = config('cashier.secret');

        return $this->stripePrice() !== null && is_string($secret) && $secret !== '';
    }

    public function isPaid(): bool
    {
        return $this !== self::Free;
    }
}
