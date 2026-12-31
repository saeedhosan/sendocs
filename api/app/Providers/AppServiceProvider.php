<?php

declare(strict_types=1);

namespace App\Providers;

use App\Auth\Services\SessionService;
use App\Mcp\Tools\AccountTool;
use App\Mcp\Tools\GetFileTool;
use App\Mcp\Tools\WriteTool;
use App\Models\Subscription;
use DateInterval;
use Illuminate\Cookie\Middleware\EncryptCookies;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Auth;
use Illuminate\Support\ServiceProvider;
use Laravel\Cashier\Cashier;
use Laravel\Mcp\Server\Registrar;
use Laravel\Passport\Passport;

class AppServiceProvider extends ServiceProvider
{
    /**
     * Register any application services.
     *
     * The session service is scoped so the guard and the controller share one
     * instance, and therefore one lookup of the session cookie.
     *
     * Cashier's own routes are not loaded: its webhook is served under /api
     * by App\Billing\Controllers\StripeWebhookController. A past-due
     * subscription keeps its plan while Stripe retries the payment; Stripe
     * cancels it once retries run out.
     *
     * Passport's own routes are not loaded either, and its device flow is off:
     * only Authorization Code with PKCE is used. The token lifetimes are owned
     * by docs/ai.md.
     */
    public function register(): void
    {
        $this->app->scoped(SessionService::class);

        Cashier::ignoreRoutes();
        Cashier::useSubscriptionModel(Subscription::class);
        Cashier::keepPastDueSubscriptionsActive();

        Passport::ignoreRoutes();
        Passport::$deviceCodeGrantEnabled = false;
        Passport::tokensCan([
            Registrar::OAUTH_SCOPE => 'View requests',
            WriteTool::SCOPE       => 'Create, change and delete requests',
            GetFileTool::SCOPE     => 'Read files the owner allows, one by one',
            AccountTool::SCOPE     => 'View the account, plan, usage and invoices',
        ]);
        Passport::defaultScopes(Registrar::OAUTH_SCOPE);
        Passport::tokensExpireIn(new DateInterval('PT1H'));
        Passport::refreshTokensExpireIn(new DateInterval('P30D'));
    }

    /**
     * Bootstrap any application services.
     */
    public function boot(): void
    {
        EncryptCookies::except((string) config('session.owner_cookie.name'));

        // The owner guard reads the opaque cookie from the sessions table.
        Auth::viaRequest('owner', function (Request $request) {
            $session = app(SessionService::class)->resolveFromRequest($request);

            if ($session !== null) {
                $request->attributes->set('owner_session', $session);
            }

            return $session?->user;
        });
    }
}
