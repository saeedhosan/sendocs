<?php

declare(strict_types=1);

namespace App\Billing\Stripe;

use Illuminate\Contracts\Foundation\Application;

/**
 * Writes a Stripe webhook signing secret into the application's .env file, so
 * an operator does not have to copy a secret that Stripe reveals only once.
 */
final readonly class WebhookSecretStore
{
    private const string KEY = 'STRIPE_WEBHOOK_SECRET';

    public function __construct(private Application $app) {}

    /**
     * Save the secret and apply it to the running configuration. Returns the
     * file written, or null when there is no writable .env file (for example
     * when the environment comes from container variables).
     */
    public function save(string $secret): ?string
    {
        $path = $this->app->environmentFilePath();

        if (! is_file($path) || ! is_writable($path)) {
            return null;
        }

        $contents = file_get_contents($path);

        if ($contents === false) {
            return null;
        }

        $line    = self::KEY.'='.$secret;
        $pattern = '/^'.self::KEY.'=.*$/m';

        $contents = preg_match($pattern, $contents) === 1
            ? (string) preg_replace_callback($pattern, static fn (): string => $line, $contents)
            : ($contents === '' ? '' : rtrim($contents, "\n")."\n").$line."\n";

        if (file_put_contents($path, $contents, LOCK_EX) === false) {
            return null;
        }

        config(['cashier.webhook.secret' => $secret]);

        return $path;
    }
}
