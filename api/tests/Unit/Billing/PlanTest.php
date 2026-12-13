<?php

declare(strict_types=1);

use App\Billing\Plan;

test('resolves the documented limits for each plan', function (): void {
    $megabyte = 1024 * 1024;

    expect([Plan::Free->requestQuota(), Plan::Pro->requestQuota(), Plan::Max->requestQuota()])->toBe([5, 25, 100])
        ->and([Plan::Free->itemsPerRequestLimit(), Plan::Pro->itemsPerRequestLimit(), Plan::Max->itemsPerRequestLimit()])->toBe([5, 10, 20])
        ->and([Plan::Free->maxFileSizeBytes(), Plan::Pro->maxFileSizeBytes(), Plan::Max->maxFileSizeBytes()])->toBe([10 * $megabyte, 25 * $megabyte, 50 * $megabyte])
        ->and([Plan::Free->storageLimitBytes(), Plan::Pro->storageLimitBytes(), Plan::Max->storageLimitBytes()])->toBe([250 * $megabyte, 10 * 1024 * $megabyte, 50 * 1024 * $megabyte])
        ->and(Plan::Free->isPaid())->toBeFalse()
        ->and(Plan::Pro->isPaid())->toBeTrue();
});
