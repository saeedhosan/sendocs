<?php

declare(strict_types=1);

namespace App\Billing;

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
     * The largest file any plan accepts; transport limits must allow it.
     */
    public static function absoluteMaxFileSizeBytes(): int
    {
        return self::Max->maxFileSizeBytes();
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

    public function isPaid(): bool
    {
        return $this !== self::Free;
    }
}
