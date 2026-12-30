<?php

declare(strict_types=1);

use App\Exceptions\ApiException;
use App\Http\Middleware\ApplyBenchmarkClientIp;
use Illuminate\Auth\AuthenticationException;
use Illuminate\Cookie\Middleware\AddQueuedCookiesToResponse;
use Illuminate\Foundation\Application;
use Illuminate\Foundation\Configuration\Exceptions;
use Illuminate\Foundation\Configuration\Middleware;
use Illuminate\Http\Exceptions\ThrottleRequestsException;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Middleware\HandleCors;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Route;
use Illuminate\Validation\ValidationException;
use Symfony\Component\HttpKernel\Exception\HttpExceptionInterface;

return Application::configure(basePath: dirname(__DIR__))
    ->withRouting(
        web: __DIR__.'/../routes/web.php',
        api: __DIR__.'/../routes/api.php',
        commands: __DIR__.'/../routes/console.php',
        health: '/health',
        then: function (): void {
            Route::prefix('internal')->group(base_path('routes/internal.php'));
        },
    )
    ->withMiddleware(function (Middleware $middleware): void {
        // The API issues its own opaque session cookie, so queued cookies must
        // reach the response here too, and they are deliberately not encrypted:
        // the stored value is a hash of the raw token the caller must present.
        $middleware->encryptCookies(except: [
            'sendocs_session',
        ]);

        $middleware->api(prepend: [
            ApplyBenchmarkClientIp::class,
            HandleCors::class,
        ]);

        $middleware->api(append: [
            AddQueuedCookiesToResponse::class,
        ]);
    })
    ->withExceptions(function (Exceptions $exceptions): void {
        $exceptions->shouldRenderJsonWhen(
            fn (Request $request): bool => $request->is('api/*', 'internal/*') || $request->expectsJson(),
        );

        // Every API error leaves as the one published envelope.
        $exceptions->render(function (ValidationException $e, Request $request): ?JsonResponse {
            if (! $request->is('api/*', 'internal/*')) {
                return null;
            }

            return ApiException::validationFailed($e->errors())->render($request);
        });

        $exceptions->render(function (AuthenticationException $e, Request $request): ?JsonResponse {
            if (! $request->is('api/*', 'internal/*')) {
                return null;
            }

            return ApiException::unauthenticated()->render($request);
        });

        $exceptions->render(function (ThrottleRequestsException $e, Request $request): ?JsonResponse {
            if (! $request->is('api/*', 'internal/*')) {
                return null;
            }

            return new ApiException(
                'rate_limited',
                'Too many requests. Try again shortly.',
                429,
                headers: $e->getHeaders(),
            )->render($request);
        });

        $exceptions->render(function (HttpExceptionInterface $e, Request $request): ?JsonResponse {
            if (! $request->is('api/*', 'internal/*')) {
                return null;
            }

            $exception = match ($e->getStatusCode()) {
                404     => new ApiException('not_found', 'Not found.', 404),
                405     => new ApiException('method_not_allowed', 'Method not allowed.', 405),
                default => null,
            };

            return $exception?->render($request);
        });
    })->create();
