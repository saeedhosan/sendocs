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
use Illuminate\Validation\ValidationException;
use League\OAuth2\Server\Exception\OAuthServerException;
use Symfony\Component\HttpKernel\Exception\HttpExceptionInterface;

return Application::configure(basePath: dirname(__DIR__))
    ->withRouting(
        web: __DIR__.'/../routes/web.php',
        api: __DIR__.'/../routes/api.php',
        commands: __DIR__.'/../routes/console.php',
        health: '/health',
    )
    ->withMiddleware(function (Middleware $middleware): void {
        // The API has no login page. Without this, a guest who does not ask for
        // JSON gets a 500 for the missing "login" route instead of a 401.
        $middleware->redirectGuestsTo(fn (): null => null);

        // The API issues its own opaque session cookie, so queued cookies must
        // reach the response here too, and they are deliberately not encrypted:
        // the stored value is a hash of the raw token the caller must present.
        $middleware->encryptCookies(except: [
            'sendocs_session',
        ]);

        // nginx and Caddy reach the API over a private network. Trusting only
        // those addresses gives rate limits the real client address, while a
        // client that connects directly still cannot choose its own.
        $middleware->trustProxies(at: ['PRIVATE_SUBNETS']);

        $middleware->api(prepend: [
            ApplyBenchmarkClientIp::class,
            HandleCors::class,
        ]);

        $middleware->api(append: [
            AddQueuedCookiesToResponse::class,
        ]);
    })
    ->withExceptions(function (Exceptions $exceptions): void {
        // An expired or revoked OAuth token is a routine 401, not a fault to log.
        $exceptions->dontReport(OAuthServerException::class);

        $exceptions->shouldRenderJsonWhen(
            fn (Request $request): bool => $request->is('api/*', 'mcp') || $request->expectsJson(),
        );

        // Every API error leaves as the one published envelope.
        $exceptions->render(function (ValidationException $e, Request $request): ?JsonResponse {
            if (! $request->is('api/*', 'mcp')) {
                return null;
            }

            return ApiException::validationFailed($e->errors())->render($request);
        });

        $exceptions->render(function (AuthenticationException $e, Request $request): ?JsonResponse {
            if (! $request->is('api/*', 'mcp')) {
                return null;
            }

            return ApiException::unauthenticated()->render($request);
        });

        $exceptions->render(function (ThrottleRequestsException $e, Request $request): ?JsonResponse {
            if (! $request->is('api/*', 'mcp')) {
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
            if (! $request->is('api/*', 'mcp')) {
                return null;
            }

            $exception = match ($e->getStatusCode()) {
                403     => new ApiException('forbidden', 'Forbidden.', 403),
                404     => new ApiException('not_found', 'Not found.', 404),
                405     => new ApiException('method_not_allowed', 'Method not allowed.', 405),
                default => null,
            };

            return $exception?->render($request);
        });
    })->create();
