<?php

declare(strict_types=1);

namespace App\DocumentRequests\Services;

use App\Auth\Services\SecureToken;
use Illuminate\Support\Carbon;

final readonly class MagicLinkService
{
    public function generate(): string
    {
        return SecureToken::generate();
    }

    public function hash(string $token): string
    {
        return SecureToken::hash($token);
    }

    public function expiry(): Carbon
    {
        return now()->addDays(14);
    }

    public function link(string $token): string
    {
        return (string) config('app.web_url').'/portal/'.$token;
    }
}
