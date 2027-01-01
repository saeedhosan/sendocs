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
- The production API image runs its own code from `/srv/api`; the source mount in `compose.yaml` is for development. The root `.env` is still linked into it read-write.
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
| `IMAGE_PREFIX`        | empty                   | Registry path in front of the image names, such as `ghcr.io/saeedhosan/`                   |
| `IMAGE_TAG`           | the image target        | Image version; `scripts/deploy.sh` sets it to the commit                                    |
| `S3_ENDPOINT`         | `http://rustfs:9000`    | S3 endpoint the API uses; set it to use a cloud provider's storage                         |
| `S3_BROWSER_ENDPOINT` | `http://localhost:9000` | Browser-reachable S3 endpoint used when signing downloads; HTTPS is required in production |

## Stripe Billing

Set the production API environment with a Stripe Live secret key and webhook signing secret before enabling paid plans.

1. Set `STRIPE_SECRET` in the production API environment.
2. Run `php artisan app:setup` from the API application directory. The webhook uses the API's `APP_URL`; pass `--webhook-url` for another address. The command detects Live mode and asks for confirmation before creating or updating Stripe products, prices, and the webhook endpoint. A newly created endpoint's signing secret is saved to the API's `.env` as `STRIPE_WEBHOOK_SECRET` (or printed when there is no `.env`). To replace only the webhook and its secret, run `php artisan cashier:webhook`.
3. Run `php artisan app:setup --check` in the production API environment and ensure the active monthly Stripe prices are present.
4. Configure the Customer Portal in the Stripe Dashboard as documented in [subscription.md](subscription.md).

The setup command does not configure the Customer Portal, or run migrations. Stripe does not reveal an existing endpoint's signing secret again, so when the command prints a new secret instead of saving it, copy it into deployment secrets before enabling paid plans. Use a Test-mode key in staging and a Live-mode key only in production. Never use a Live key in staging.

## MCP Server

External AI apps connect to `/mcp` on the API's address. It is off by default. To turn it on:

1. Run `php artisan passport:keys` once in the API directory. It writes the token signing keys to `storage/oauth-*.key`; keep them private and out of Git. On a host without persistent storage, such as the production image, set their contents as `PASSPORT_PRIVATE_KEY` and `PASSPORT_PUBLIC_KEY` instead.
2. Set `MCP_ENABLED=true` in the API's `.env`, then run `php artisan optimize`.

Replacing the keys disconnects every AI app.

## Deployment

Two environments deploy over GitHub Actions using a shared hosting SSH/SCP model.

**Deployment gap:** the Docker production image and Compose load-test stack use FrankenPHP/Octane, but the current shared hosting SCP workflows still deploy PHP source and run Artisan commands directly. They do not start or supervise a persistent Octane server. Therefore, this runtime migration does not by itself switch the live shared hosting deployment to FrankenPHP. Before claiming live production uses Octane, the deployment host must be confirmed to support a long-running FrankenPHP process and a reliable restart/supervision mechanism, or the deployment target must move to the production Docker stack.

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
| `AI_PATH`  | Absolute remote AI service app root (production only)                |

Each environment uses its own `API_URL` because the URL is embedded in the frontend build. Never place production credentials in the staging environment.

### AI Service on shared hosting

Production deploys the AI service in its own job, next to the API and web jobs. The host cannot run npm, so the workflow builds the service on GitHub and uploads the `ai` folder with `dist` and its production packages in `node_modules`. On the server it runs the migrations with the `node` of the app's Setup Node.js App environment and restarts Passenger through `tmp/restart.txt`.

One-time setup:

1. Create a PostgreSQL database and user for the AI service.
2. In **Setup Node.js App**, create an app with Node.js 24.2 or newer, in production mode, with its root at `AI_PATH`, its URL as the AI service's domain, and `server.cjs` as the startup file. Do not run NPM Install.
3. Put the AI service's `.env` in `AI_PATH` (see `ai/.env.example`, with `APP_ENV=production`) and keep a copy of `AI_ENCRYPTION_KEY` with the database backups.
4. Set `AI_SERVICE_URL` and `AI_SERVICE_TOKEN` in the API's `.env`, and run the scheduler and a queue worker from cron. The worker must name the `ai` queue; without it, files wait forever and are never read:

   ```cron
   * * * * * cd <API_PATH> && php artisan schedule:run
   * * * * * cd <API_PATH> && php artisan queue:work --queue=default,ai --stop-when-empty --max-time=55
   ```

   `php artisan ai:ingestions:status` shows files that are waiting or failed.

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

## Cloud Server (Optional)

A second way to run production: the Docker images on one small AWS or Google Cloud server. It is separate from the shared hosting deployment above, and nothing here runs until you set it up. [TD-013](decisions.md#td-013---optional-cloud-server) explains the choices.

```text
Browser -> Caddy (HTTPS) -> web (nginx, React files) -> api -> pgsql, redis, ai
                                                         |
                                                         +-> object storage: documents, backups
```

| Path                          | Purpose                                                           |
| :---------------------------- | :---------------------------------------------------------------- |
| `cloud/aws/terraform/`        | AWS network, server, buckets, and permissions                     |
| `cloud/gcp/terraform/`        | The same for Google Cloud                                         |
| `compose.yaml`                | The same file as in development; `.env` switches it to production |
| `scripts/cloud-init.yaml`     | First-boot setup of a new server                                  |
| `scripts/Caddyfile`           | HTTPS in front of the web container                               |
| `scripts/deploy.sh`           | Backs up, migrates, and starts the checked-out commit             |
| `scripts/backup.sh`           | Copies both databases to the backup bucket; also runs daily       |
| `scripts/restore.sh`          | Lists, checks, or restores backups                                |
| `.github/workflows/cloud.yml` | Checks the files, builds the images, deploys, and runs smoke tests |

Set up only one provider. The default server, its public address, and a 30 GB disk cost about $20 a month on either one (`us-east-1` or `us-central1`). Storage and traffic are extra. Check current prices first.

### 1. Create the cloud resources

You need Terraform and an admin login for the provider on your computer. Terraform keeps its state in a bucket that you create once. Review each plan, and type `yes` only if it is right.

**AWS**

```bash
export AWS_REGION=us-east-1
STATE_BUCKET=sendocs-terraform-$(aws sts get-caller-identity --query Account --output text)

aws s3 mb "s3://$STATE_BUCKET"
aws s3api put-bucket-versioning --bucket "$STATE_BUCKET" --versioning-configuration Status=Enabled

cd cloud/aws/terraform
terraform init -backend-config="bucket=$STATE_BUCKET" -backend-config="region=$AWS_REGION"
terraform apply -var="region=$AWS_REGION"
```

If the account already has a GitHub OIDC provider, import it first: `terraform import -var="region=$AWS_REGION" aws_iam_openid_connect_provider.github <arn>`. In a fork, set `github_subject` to the subject prefix shown in the repository's Actions OIDC settings.

**Google Cloud**

```bash
export PROJECT_ID=<project id>
gcloud config set project "$PROJECT_ID"
gcloud auth application-default login
gcloud services enable compute.googleapis.com cloudresourcemanager.googleapis.com iam.googleapis.com \
    iamcredentials.googleapis.com iap.googleapis.com oslogin.googleapis.com sts.googleapis.com

gcloud storage buckets create "gs://sendocs-terraform-$PROJECT_ID" --location=us-central1 \
    --uniform-bucket-level-access --public-access-prevention
gcloud storage buckets update "gs://sendocs-terraform-$PROJECT_ID" --versioning

cd cloud/gcp/terraform
terraform init -backend-config="bucket=sendocs-terraform-$PROJECT_ID"
terraform apply -var="project_id=$PROJECT_ID" -var="region=us-central1" -var="zone=us-central1-a"

# Prints the storage key for the server's .env. The secret is shown only once.
gcloud storage hmac create "$(terraform output -raw storage_service_account)"
```

In a fork, set `github_repository_id` to the repository's numeric id.

On both providers, the server and buckets are protected from deletion, and a new Ubuntu image or an edited `cloud-init.yaml` does not replace a running server. Point the domain's `A` record at the `server_ip` output.

### 2. Configure the server

Open a shell, then run `sudo -i`:

- **AWS:** `aws ssm start-session --target <instance_id>` (needs the Session Manager plugin)
- **Google Cloud:** `gcloud compute ssh sendocs --zone <zone> --tunnel-through-iap`

The first boot takes a few minutes; `cloud-init status --wait` tells you when it is done. Create `.env` with `cp .env.example .env && chmod 600 .env` in `/opt/sendocs`, and set these values. Secrets live only in this file, never in Terraform or the images, so keep a copy in a password manager. Without `APP_KEY` and `AI_ENCRYPTION_KEY`, a restored database cannot be fully read.

| Variable                                       | Value                                                        |
| :--------------------------------------------- | :----------------------------------------------------------- |
| `DOMAIN`                                       | Public domain, such as `app.example.com`; add the line       |
| `APP_ENV`, `APP_DEBUG`, `LOG_CHANNEL`          | `production`, `false`, `stderr`                              |
| `API_TARGET`, `WEB_TARGET`, `AI_TARGET`        | `prod` in each                                               |
| `IMAGE_PREFIX`                                 | `ghcr.io/saeedhosan/`; add the line                          |
| `APP_URL`, `WEB_URL`, `API_URL`                | `https://<domain>` in each                                   |
| `GOOGLE_REDIRECT_URI`                          | `https://<domain>/auth/google/callback`                      |
| `APP_KEY`, `AI_ENCRYPTION_KEY`                 | `base64:` and the output of `openssl rand -base64 32`, a different one for each |
| `AI_SERVICE_TOKEN`                             | Output of `openssl rand -hex 32`                             |
| `POSTGRES_PASSWORD`, `DB_PASSWORD`             | The same `openssl rand -hex 32` output in both               |
| `AI_DB_PASSWORD`                               | Another `openssl rand -hex 32` output                        |
| Mail, Stripe, Google, and AI provider settings | As for any production environment                            |

Storage uses the same variables on both providers. Add the ones that are missing:

| Variable                                                                  | AWS                                 | Google Cloud                     |
| :------------------------------------------------------------------------ | :---------------------------------- | :------------------------------- |
| `S3_ENDPOINT`, `S3_BROWSER_ENDPOINT`                                      | `https://s3.<region>.amazonaws.com` | `https://storage.googleapis.com` |
| `S3_REGION`                                                               | The Terraform region                | `auto`                           |
| `S3_BUCKET`                                                               | `documents_bucket` output           | `documents_bucket` output        |
| `BACKUP_BUCKET`                                                           | `backups_bucket` output             | `backups_bucket` output          |
| `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY`                                | Add both and leave them empty       | The storage key from step 1      |
| `AWS_REQUEST_CHECKSUM_CALCULATION`, `AWS_RESPONSE_CHECKSUM_VALIDATION`    | Not needed                          | `when_required` in both          |

On AWS, the empty keys make the app use the server's own role instead of a stored key. The MCP server is not reachable in this setup.

### 3. Connect GitHub

In **Settings → Environments**, create `production`, add yourself as a required reviewer, and allow only the `main` branch. Without a reviewer, a deploy started by hand does not wait for approval. Add `DOMAIN` with the same domain as in `.env`, and the variables of your provider; none is secret:

| AWS variable          | Value                        | Google Cloud variable            | Value                               |
| :-------------------- | :--------------------------- | :------------------------------- | :---------------------------------- |
| `AWS_REGION`          | The Terraform region         | `GCP_PROJECT_ID`                 | The project id                      |
| `AWS_INSTANCE_ID`     | The `instance_id` output     | `GCP_ZONE`                       | The Terraform zone                  |
| `AWS_DEPLOY_ROLE_ARN` | The `deploy_role_arn` output | `GCP_WORKLOAD_IDENTITY_PROVIDER` | The `workload_identity_provider` output |
|                       |                              | `GCP_DEPLOY_SERVICE_ACCOUNT`     | The `deploy_service_account` output |

### 4. Deploy

Run the **Cloud** workflow on `main` from the Actions tab and choose the provider. It checks the files, builds the images, and waits for your approval. It then deploys and checks the home page, `/health`, and the API. A push to `main` only runs the checks.

GitHub may create the three `sendocs-*` packages as private. In that case the first deploy cannot download them: make each package public in its settings, then run the failed job again.

To go back, open a shell on the server, check out an older commit in `/opt/sendocs`, and run `scripts/deploy.sh`. Migrations are not reversed.

### Backups and Recovery

Backups run daily at 02:00 UTC and before each deploy. Backups expire after 30 days, so data deleted in the app stays in them until then. The server can add backups but not delete them. Uploaded documents live in object storage and are not in these backups.

```bash
scripts/restore.sh                    # list backups
scripts/restore.sh --check <name>     # restore into temporary databases, then drop them
scripts/restore.sh --replace <name>   # replace the live databases
journalctl -t sendocs-backup          # results of the daily backup
```

Run `--check` after setup and once a month. If the server is lost, everything since the last backup is lost too, except uploaded files. To recover:

1. Turn off deletion protection on the old server and delete it in the provider's console.
2. Run `terraform state rm aws_instance.server` (or `google_compute_instance.server`), then `terraform apply` as in step 1 to create a new server. The address stays the same.
3. Repeat step 2 with the saved `.env`. On AWS, also update `AWS_INSTANCE_ID` in GitHub.
4. Run the **Cloud** workflow, then `scripts/restore.sh --replace <name>`.

### Monitoring

- Point an uptime monitor, such as UptimeRobot, at `https://<domain>/health` and have it email you.
- Containers log to stdout and stderr. Read them with `docker compose logs -f api worker ai`.

### When to Upgrade

| Signal                                                 | Next step                                                                       |
| :----------------------------------------------------- | :------------------------------------------------------------------------------ |
| Memory stays above 80%, or the server swaps during use | Set `instance_type` to `t3a.medium`, or `machine_type` to `e2-medium` (a short restart) |
| CPU stays above 60%                                    | Move to a larger x86 server                                                     |
| Disk above 70%                                         | Raise `disk_size_gb` on AWS, or run `gcloud compute disks resize`               |
| Losing up to a day of data becomes unacceptable        | Move PostgreSQL to a managed service                                            |
| Deploy interruptions or one server become unacceptable | Move PostgreSQL and Redis off the server, then add a second                     |
