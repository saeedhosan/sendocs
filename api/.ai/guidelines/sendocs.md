# Sendocs API

## Code layout

- Code is grouped by domain, not by Laravel type: `app/Auth`, `app/Account`, `app/DocumentRequests`, `app/Portal`, `app/Storage`. Each domain holds `Actions/`, `Controllers/`, `Requests/`, `Resources/`, `Services/` as needed. Models stay in `app/Models`.
- Controllers stay thin: inject the Action, call `handle()` (or `execute()` for deletes), return a Resource with `->resolve($request)` inside `response()->json(...)`.
- Actions are `final readonly` classes with constructor-injected services. Multi-row writes run in `DB::transaction()` and lock the owner row (`lockForUpdate()`) when checking quotas.
- Every PHP file starts with `declare(strict_types=1);`.
- Models use `HasUuids` and the `#[Fillable([...])]` attribute; PostgreSQL constraints enforce invariants.

## API rules

- Routes live in `routes/v1/{auth,owner,portal}.php` under the `/api/v1` prefix. Owner routes use the `auth:owner` guard (opaque session cookie backed by the `sessions` table; not Sanctum, not the `web` guard).
- Every state-changing owner route adds `VerifyCsrfToken` and a named throttle; limiters are defined in `AppServiceProvider`.
- Portal routes resolve the client through `ResolveMagicLink`; never look up a request by its raw token.
- Errors: throw `App\Exceptions\ApiException` (use its named constructors where one fits). Codes are stable snake_case strings; do not return ad hoc JSON errors.
- Object deletes go through `App\Storage\StorageDeletionOutbox`, never directly from a request; `storage:cleanup` retries them every minute.
- Downloads use `DocumentDownloadUrl` (short-lived signed URL), never a public path.
- Code runs under Octane: no request state in static properties or singletons.

## Tests

- Pest. Feature tests in `tests/Feature/<Domain>/` use `RefreshDatabase`; shared helpers (sign-in, devices, CSRF) are in `tests/Support/helpers.php`.
- Without Docker env vars, tests run on in-memory SQLite (`phpunit.xml`); in Compose they run on PostgreSQL.
- Run one file first: `php artisan test --compact tests/Feature/DocumentRequests/CreateRequestTest.php`.
- Type coverage must stay at 100% (`composer test:coverage`): type every parameter and return.
- PHPStan runs at level 4 on `app/`.
