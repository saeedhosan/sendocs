<?php

declare(strict_types=1);

namespace App\DocumentRequests\Services;

use App\Auth\Services\SecureToken;
use Illuminate\Support\Carbon;

final readonly class MagicLinkService
{
    public const int DEFAULT_DAYS = 3;

    public const int MAX_DAYS = 15;

    public function generate(): string
    {
        return SecureToken::generate();
    }

    public function hash(string $token): string
    {
        return SecureToken::hash($token);
    }

    public function expiry(int $days = self::DEFAULT_DAYS): Carbon
    {
        return now()->addDays($days);
    }

    public function link(string $token): string
    {
        return config('app.web_url').'/portal/'.$token;
    }
}
