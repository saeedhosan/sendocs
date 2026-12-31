<?php

declare(strict_types=1);

use App\Providers\AppServiceProvider;
use App\Providers\RateLimiterProvider;

return [
    AppServiceProvider::class,
    RateLimiterProvider::class,
];
