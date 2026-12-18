<?php

declare(strict_types=1);

namespace Tests\Support;

use RuntimeException;
use Stripe\HttpClient\ClientInterface;

/**
 * Answers Stripe API calls from canned routes and records every request, so
 * no test reaches Stripe. A call without a route fails the test.
 */
final class FakeStripe implements ClientInterface
{
    /** @var list<array{method: string, path: string, params: array<string, mixed>}> */
    public array $requests = [];

    /** @var array<string, list<array{0: array<string, mixed>, 1: int}>> */
    private array $routes = [];

    /**
     * Queue an answer for "METHOD /v1/path", where the path may use * for an
     * id. The last queued answer for a route repeats once the others are
     * used up.
     *
     * @param  array<string, mixed>  $body
     */
    public function on(string $route, array $body, int $status = 200): self
    {
        $this->routes[$route][] = [$body, $status];

        return $this;
    }

    /**
     * Drop every queued answer for a route.
     */
    public function forget(string $route): self
    {
        unset($this->routes[$route]);

        return $this;
    }

    /**
     * Answer a route with a Stripe API error.
     */
    public function failOn(string $route, int $status = 400, string $message = 'No such customer: cus_secret123; request req_abc123'): self
    {
        return $this->on($route, ['error' => ['type' => 'invalid_request_error', 'message' => $message]], $status);
    }

    /**
     * @param  string  $method
     * @param  string  $absUrl
     * @param  array<string, string>  $headers
     * @param  array<string, mixed>  $params
     * @param  bool  $hasFile
     * @param  string  $apiMode
     * @param  int|null  $maxNetworkRetries
     * @return array{0: string, 1: int, 2: array<string, string>}
     */
    public function request($method, $absUrl, $headers, $params, $hasFile, $apiMode = 'v1', $maxNetworkRetries = null): array
    {
        $path = (string) parse_url($absUrl, PHP_URL_PATH);
        $key  = strtoupper($method).' '.$path;

        $this->requests[] = ['method' => strtoupper($method), 'path' => $path, 'params' => $params];

        $route = $this->match($key) ?? throw new RuntimeException("Unexpected Stripe call: {$key}");
        $next  = count($this->routes[$route]) > 1 ? array_shift($this->routes[$route]) : $this->routes[$route][0];

        return [json_encode($next[0], JSON_THROW_ON_ERROR), $next[1], ['request-id' => 'req_fake']];
    }

    /**
     * The requests made to one route.
     *
     * @return list<array<string, mixed>>
     */
    public function sent(string $route): array
    {
        return array_values(array_map(
            static fn (array $request): array => $request['params'],
            array_filter($this->requests, static fn (array $request): bool => fnmatch($route, $request['method'].' '.$request['path'])),
        ));
    }

    /**
     * Whether any call reached Stripe.
     */
    public function wasCalled(): bool
    {
        return $this->requests !== [];
    }

    private function match(string $key): ?string
    {
        if (isset($this->routes[$key])) {
            return $key;
        }

        foreach (array_keys($this->routes) as $route) {
            if (fnmatch($route, $key)) {
                return $route;
            }
        }

        return null;
    }
}
