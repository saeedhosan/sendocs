<?php

declare(strict_types=1);

use Illuminate\Contracts\View\Factory;
use Illuminate\Contracts\View\View;
use Illuminate\Support\Facades\Route;
use Symfony\Component\HttpFoundation\BinaryFileResponse;

Route::get('/docs/openapi/{file}', function (string $file): BinaryFileResponse {
    $path = base_path('docs/openapi/'.$file);

    abort_unless(is_file($path), 404);

    return response()->file($path, ['Content-Type' => 'text/yaml']);
})->where('file', '(components/)?[a-z-]+\.yml');

Route::get('/docs', fn (): Factory|View => view('docs'));

Route::get('/hello', fn (): string => 'Hello 2');
