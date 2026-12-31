<?php

declare(strict_types=1);

use Illuminate\Http\Request;
use Illuminate\Support\Facades\Route;

beforeEach(function (): void {
    Route::get('/client', fn (Request $request): array => [
        'ip'     => $request->ip(),
        'secure' => $request->isSecure(),
    ]);
});

test('a proxy on a private network passes on the client address and scheme', function (): void {
    $this->withServerVariables(['REMOTE_ADDR' => '172.18.0.5'])
        ->withHeaders(['X-Forwarded-For' => '203.0.113.7, 172.18.0.9', 'X-Forwarded-Proto' => 'https'])
        ->get('/client')
        ->assertExactJson(['ip' => '203.0.113.7', 'secure' => true]);
});

test('a client that connects directly cannot choose its address', function (): void {
    $this->withServerVariables(['REMOTE_ADDR' => '198.51.100.4'])
        ->withHeaders(['X-Forwarded-For' => '203.0.113.7', 'X-Forwarded-Proto' => 'https'])
        ->get('/client')
        ->assertExactJson(['ip' => '198.51.100.4', 'secure' => false]);
});
