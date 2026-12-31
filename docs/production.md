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

## AWS Server (Optional)

A second way to run production: the Docker images on one small AWS server. It is separate from the cPanel deployment above, and nothing here runs until you set it up. [TD-013](decisions.md#td-013---optional-aws-server) explains the choices.

```text
Browser -> Caddy (HTTPS) -> web (nginx, React files) -> api -> pgsql, redis, ai
                                                         |
                                                         +-> S3: documents, backups
```

| Path                              | Purpose                                                           |
| :-------------------------------- | :---------------------------------------------------------------- |
| `cloud/aws/terraform/`            | Network, server, buckets, and permissions                         |
| `scripts/compose.production.yaml` | What production changes in the root `compose.yaml`                |
| `scripts/Caddyfile`               | HTTPS in front of the web container                               |
| `scripts/deploy.sh`               | Backs up, migrates, and starts the checked-out commit             |
| `scripts/backup.sh`               | Copies both databases to the backup bucket; also runs daily       |
| `scripts/restore.sh`              | Lists, checks, or restores backups                                |
| `.github/workflows/cloud.yml`     | Checks the files, builds the images, deploys, and runs smoke tests |

The default server costs about $18 a month in `us-east-1`: the `t4g.small` instance, its public address, and a 30 GB disk. Storage and traffic are extra. Check current AWS prices first.

### 1. Create the AWS resources

You need Terraform and an AWS login with admin access on your computer. Terraform keeps its state in a bucket that you create once:

```bash
export AWS_REGION=us-east-1
STATE_BUCKET=sendocs-terraform-$(aws sts get-caller-identity --query Account --output text)

aws s3 mb "s3://$STATE_BUCKET"
aws s3api put-bucket-versioning --bucket "$STATE_BUCKET" --versioning-configuration Status=Enabled
```

New buckets are private and encrypted by default. Then review the plan, and type `yes` only if it is right:

```bash
cd cloud/aws/terraform
terraform init -backend-config="bucket=$STATE_BUCKET" -backend-config="region=$AWS_REGION"
terraform apply -var="region=$AWS_REGION"
```

- If the AWS account already has a GitHub OIDC provider, import it first: `terraform import -var="region=$AWS_REGION" aws_iam_openid_connect_provider.github <arn>`.
- In a fork, set `github_subject` to the subject prefix shown in the repository's Actions OIDC settings.
- The server and buckets are protected from deletion. A new Ubuntu image or an edited `cloud-init.yaml` does not replace a running server.

Point the domain's `A` record at the `server_ip` output.

### 2. Configure the server

Open a shell with `aws ssm start-session --target <instance_id>` (it needs the Session Manager plugin), then run `sudo -i`. The first boot takes a few minutes; `cloud-init status --wait` tells you when it is done.

Create `.env` with `cp .env.example .env && chmod 600 .env` in `/opt/sendocs`, and set these values. Secrets live only in this file, never in Terraform or the images, so keep a copy in a password manager. Without `APP_KEY` and `AI_ENCRYPTION_KEY`, a restored database cannot be fully read.

| Variable                                         | Value                                                       |
| :----------------------------------------------- | :---------------------------------------------------------- |
| `DOMAIN`                                         | Public domain, such as `app.example.com`                    |
| `APP_KEY`, `AI_ENCRYPTION_KEY`                   | A separate `base64:$(openssl rand -base64 32)` for each     |
| `AI_SERVICE_TOKEN`                               | `openssl rand -hex 32`                                      |
| `POSTGRES_PASSWORD`, `DB_PASSWORD`               | The same `openssl rand -hex 32` value in both               |
| `AI_DB_PASSWORD`                                 | Another `openssl rand -hex 32` value                        |
| `S3_REGION`                                      | The Terraform region                                        |
| `S3_ENDPOINT`                                    | `https://s3.<region>.amazonaws.com`                         |
| `S3_BUCKET`, `BACKUP_BUCKET`                     | The `documents_bucket` and `backups_bucket` outputs         |
| `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY`       | Leave unset on AWS; other storage providers need them       |
| `COMPOSE_FILE`                                   | `compose.yaml:scripts/compose.production.yaml`              |
| Mail, Stripe, Google, and AI provider settings   | As for any production environment                           |

The app's URLs, storage, and logging settings come from these in `scripts/compose.production.yaml`. The MCP server is not reachable in this setup.

### 3. Connect GitHub

In **Settings → Environments**, create `production`, add yourself as a required reviewer, and allow only the `main` branch. Without a reviewer, a deploy started by hand does not wait for approval. Add these environment variables; none is secret:

| Variable              | Value                        |
| :-------------------- | :--------------------------- |
| `AWS_REGION`          | The Terraform region         |
| `AWS_INSTANCE_ID`     | The `instance_id` output     |
| `AWS_DEPLOY_ROLE_ARN` | The `deploy_role_arn` output |
| `DOMAIN`              | The same domain as in `.env` |

### 4. Deploy

Run the **Cloud** workflow on `main` from the Actions tab. It checks the files, builds the images, and waits for your approval. It then deploys and checks the home page, `/health`, and the API. A push to `main` only runs the checks.

GitHub may create the three `sendocs-*` packages as private. In that case the first deploy cannot download them: make each package public in its settings, then run the failed job again.

To go back, open a shell on the server, check out an older commit in `/opt/sendocs`, and run `scripts/deploy.sh`. Migrations are not reversed.

### Backups and Recovery

Backups run daily at 02:00 UTC and before each deploy. Backups expire after 30 days, so data deleted in the app stays in them until then. The server can add backups but not delete them. Uploaded documents live in S3 and are not in these backups.

```bash
scripts/restore.sh                    # list backups
scripts/restore.sh --check <name>     # restore into temporary databases, then drop them
scripts/restore.sh --replace <name>   # replace the live databases
journalctl -t sendocs-backup          # results of the daily backup
```

Run `--check` after setup and once a month. If the server is lost, everything since the last backup is lost too, except uploaded files. To recover:

1. Run `terraform state rm aws_instance.server`, then `terraform apply` to create a new server. The address stays the same. Delete the old server in the AWS console.
2. Repeat step 2 with the saved `.env`, and update `AWS_INSTANCE_ID` in GitHub.
3. Run the **Cloud** workflow, then `scripts/restore.sh --replace <name>`.

### Monitoring

- Point an uptime monitor, such as UptimeRobot, at `https://<domain>/health` and have it email you.
- Containers log to stdout and stderr. Read them with `docker compose logs -f api worker ai`.

### When to Upgrade

| Signal                                                   | Next step                                                    |
| :------------------------------------------------------- | :----------------------------------------------------------- |
| Memory stays above 80%, or the server swaps during use   | Set `instance_type` to `t4g.medium` (a short restart)        |
| CPU stays above 60%, or CPU credits run out              | Move to a larger or non-burstable Arm instance               |
| Disk above 70%                                           | Raise `disk_size_gb`                                         |
| Losing up to a day of data becomes unacceptable          | Move PostgreSQL to a managed service                         |
| Deploy interruptions or one server become unacceptable   | Move PostgreSQL and Redis off the server, then add a second  |
