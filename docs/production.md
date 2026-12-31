# Production

How to run and deploy production. For local development, see [development.md](development.md).

## Production Mode

Set `API_TARGET=prod` and `WEB_TARGET=prod` in `.env`, then run the commands from the development Quick Start:

```bash
cp -n .env.example .env          # set API_TARGET=prod and WEB_TARGET=prod
docker compose build             # build production images
docker compose run --rm migrate  # run database migrations
docker compose up -d             # start production services
```

- Web: [http://localhost:3000](http://localhost:3000); nginx serves the bundle and reverse-proxies `/api` and `/health` over HTTP to the Laravel Octane server running on FrankenPHP.
- Set `WEB_BIND=0.0.0.0` to expose publicly; `API_BIND=0.0.0.0` only to reach the API directly.
- The root `.env` is mounted read-write into the Laravel containers.
- Set `S3_BROWSER_ENDPOINT` to the HTTPS S3 API endpoint that clients' browsers can reach.

## Compose Variables

Compose reads these from the root `.env`; the application does not.

| Variable              | Default                 | Purpose                                                                                    |
| :-------------------- | :---------------------- | :----------------------------------------------------------------------------------------- |
| `API_TARGET`          | `dev`                   | Dockerfile stage built for the API and worker                                              |
| `WEB_TARGET`          | `dev`                   | Dockerfile stage built for the web service                                                 |
| `WEB_BIND`            | `127.0.0.1`             | Address the published web port binds to                                                    |
| `WEB_PORT`            | `3000`                  | Port published for the web service                                                         |
| `API_BIND`            | `127.0.0.1`             | Address the published API port binds to                                                    |
| `API_PORT`            | `8000`                  | Port published for the API                                                                 |
| `POSTGRES_BIND`       | `127.0.0.1`             | Address the published PostgreSQL port binds to                                             |
| `S3_BROWSER_ENDPOINT` | `http://localhost:9000` | Browser-reachable S3 endpoint used when signing downloads; HTTPS is required in production |

## Stripe Billing

Set the production API environment with a Stripe Live secret key and webhook signing secret before enabling paid plans.

1. Set `STRIPE_SECRET` in the production API environment.
2. Run `php artisan app:setup --webhook-url=https://your-domain.com/api/v1/billing/webhooks/stripe` from the API application directory. The command detects Live mode and asks for confirmation before creating or updating Stripe products, prices, and the webhook endpoint. A newly created endpoint's signing secret is saved to the API's `.env` as `STRIPE_WEBHOOK_SECRET` (or printed when there is no `.env`). To replace only the webhook and its secret, run `php artisan cashier:webhook --url=https://your-domain.com/api/v1/billing/webhooks/stripe`. Omit the option if the endpoint is configured in the Stripe Dashboard.
3. Run `php artisan app:setup --check` in the production API environment and ensure the active monthly Stripe prices are present.
4. Configure the Customer Portal in the Stripe Dashboard as documented in [subscription.md](subscription.md).

The setup command does not edit deployment secrets, configure the Customer Portal, or run migrations. Stripe does not reveal an existing endpoint's signing secret again, so copy a newly created secret into deployment secrets before enabling paid plans. Use a Test-mode key in staging and a Live-mode key only in production. Never use a Live key in staging.

## MCP Server

External AI apps connect to `/mcp` on the API's address. It is off by default. To turn it on:

1. Run `php artisan passport:keys` once in the API directory. It writes the token signing keys to `storage/oauth-*.key`; keep them private and out of Git. On a host without persistent storage, such as the production image, set their contents as `PASSPORT_PRIVATE_KEY` and `PASSPORT_PUBLIC_KEY` instead.
2. Set `MCP_ENABLED=true` in the API's `.env`, then run `php artisan optimize`.

Replacing the keys disconnects every AI app.

## Deployment

Two environments deploy over GitHub Actions using a cPanel SSH/SCP model.

**Deployment gap:** the Docker production image and Compose load-test stack use FrankenPHP/Octane, but the current cPanel SCP workflows still deploy PHP source and run Artisan commands directly. They do not start or supervise a persistent Octane server. Therefore, this runtime migration does not by itself switch the live cPanel deployment to FrankenPHP. Before claiming live production uses Octane, the deployment host must be confirmed to support a long-running FrankenPHP process and a reliable restart/supervision mechanism, or the deployment target must move to the production Docker stack.

| Environment | Trigger                             | Workflow                       |
| :---------- | :---------------------------------- | :----------------------------- |
| Stage       | push to `stage`, or manual dispatch | `.github/workflows/stage.yml`  |
| Production  | `v*` tag contained in `main`        | `.github/workflows/deploy.yml` |

Configure these secrets per environment under **Settings → Environments**:

| Secret     | Purpose                                                              |
| :--------- | :------------------------------------------------------------------- |
| `API_URL`  | Base URL of that environment's Laravel API, without a trailing slash |
| `SSH_HOST` | SSH hostname                                                         |
| `SSH_USER` | SSH username                                                         |
| `SSH_PORT` | SSH port                                                             |
| `SSH_KEY`  | Private key accepted by the server                                   |
| `WEB_PATH` | Absolute remote directory served by the frontend domain              |
| `API_PATH` | Absolute remote Laravel application directory                        |

Each environment uses its own `API_URL` because the URL is embedded in the frontend build. Never place production credentials in the staging environment.

### Release

The tag must point to a commit already in `main`. The workflow runs API and web checks, then deploys through the `production` Environment, where reviewers can be required.

```bash
git switch main
git pull --ff-only origin main
git tag -a v1.0.0 -m "Release v1.0.0"
git push origin v1.0.0
```

The tag triggers deployment; a GitHub Release is optional. Protect release tags with repository rulesets.

### Limits

- SCP copies into the live directories: not atomic, not zero-downtime, no rollback when a health check fails.
- Keep migrations backward-compatible.
- Retain a known-good copy before each production deployment.
