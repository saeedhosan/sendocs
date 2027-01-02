# Development

How Sendocs is structured and run locally. For production, see [production.md](production.md).

Sendocs uses a monorepo containing the Laravel API, React web UI, and internal TypeScript AI service. Each deployable surface lives in its own top-level directory with independent dependencies and build configuration. Mobile and desktop clients are future surfaces.

## Table of Contents

- [Project structures](#project-structures)
- [Directory ownership](#directory-ownership)
- [Toolchain](#toolchain)
- [Containers](#containers)
- [Environments](#environments)
- [Workflow files](#workflow-files)
- [Root commands](#root-commands)
- [Quick start (docker)](#quick-start-docker)
- [Running a single service](#running-a-single-service)
- [Tests and quality](#tests-and-quality)
- [Security checks](#security-checks)
- [Running without Docker](#running-without-docker)
- [Ports](#ports)

## Project structures

```text
sendocs/
├── .github/          Automation
│   ├── workflows/    Dispatch and reusable per-surface workflows
│   ├── actions/      Shared composite steps
│   ├── dependabot.yml
│   └── CODEOWNERS
├── api/              Laravel API application
│   ├── app/
│   ├── database/
│   ├── routes/
│   ├── tests/
│   ├── docker/       Container entrypoint and PHP configuration
│   ├── Dockerfile    Development and production images
│   ├── composer.json
│   └── composer.lock
├── web/              React web application
│   ├── src/
│   ├── tests/
│   ├── docker/       Static server and API gateway configuration
│   ├── Dockerfile    Development and production images
│   ├── package.json
│   └── bun.lock
├── ai/               Internal AI service (Fastify + TypeScript); see ai.md
│   ├── app/
│   ├── bootstrap/
│   ├── config/
│   ├── database/
│   ├── routes/
│   ├── tests/
│   ├── Dockerfile    Development and production images
│   └── package.json
├── mobile/           Mobile client, when scheduled
├── desktop/          Desktop client, when scheduled
├── docs/             Design documents (OpenAPI contract is in api/docs/openapi/)
├── scripts/          Helper scripts: migrations, bucket setup, security checks
├── compose.yaml      Service composition for every environment
└── .env.example      Documented environment variables
```

## Directory Ownership

| Directory  | Responsibility                                 |
| :--------- | :--------------------------------------------- |
| `.github/` | Continuous integration, delivery               |
| `api/`     | REST API, business rules, and backend services |
| `web/`     | Owner dashboard and client portal UI           |
| `ai/`      | Internal AI service: ingestion, retrieval, and streamed answers |
| `mobile/`  | Future mobile client                           |
| `desktop/` | Future desktop client                          |
| `docs/`    | Product, technical, documentation              |

- Each deployable owns its dependencies, configuration, tests, build, and Dockerfile.
- The root `compose.yaml` owns only how the services are composed and run together.

## Toolchain

| Directory | Manifest        | Lockfile        | Dependencies        | Runtime |
| :-------- | :-------------- | :-------------- | :------------------ | :------ |
| `api/`    | `composer.json` | `composer.lock` | `api/vendor/`       | PHP 8.4 + FrankenPHP / Octane |
| `web/`    | `package.json`  | `bun.lock`      | `web/node_modules/` | Bun     |
| `ai/`      | `package.json` | `bun.lock` | `ai/node_modules/` | Bun (Node.js-compatible runtime) |

## Containers

| Service     | Purpose                                                        |
| :---------- | :------------------------------------------------------------- |
| `api`       | Laravel HTTP API served by Octane on FrankenPHP in development and production |
| `worker`    | Separate Laravel queue worker for account email and AI ingestion (`default,ai`) |
| `scheduler` | Separate Laravel scheduler; retries durable object cleanup every minute |
| `ai`        | Internal Fastify AI service; no published port; own `sendocs_ai` database in `pgsql`. See ai.md |
| `web`       | Vite development server, or the built assets behind nginx |
| `pgsql`     | PostgreSQL database |

The API container is a long-lived Octane application server. Queue and scheduler processes remain separate PHP CLI processes and do not run inside Octane workers. Development uses one worker recycled after every request so code changes are picked up without an external file watcher; production uses Octane's automatic worker sizing and recycles workers after a bounded number of requests.

## Environments

- Each application surface has its own environment configuration.
- The root `.env` holds the variables Compose passes to every container.
- Secrets must never appear in client bundles, build artifacts, or runtime payloads.

## Workflow Files

| Workflow file                  | Purpose                        |
| :----------------------------- | :----------------------------- |
| `.github/workflows/ci.yml`     | API, AI, and web checks, and [security checks](#security-checks) |
| `.github/workflows/build.yml`  | Container tests and production image build |
| `.github/workflows/stage.yml`  | Stage deployment               |
| `.github/workflows/deploy.yml` | Test and production deploy     |
| `.github/workflows/eval.yml`   | [Ask AI evaluation](ai.md#evaluation), started by hand |

## Root Commands

| Command                                     | Purpose                                |
| :------------------------------------------ | :------------------------------------- |
| `docker compose up --build`                 | Build images, and start all services   |
| `docker compose up`                         | Start services (using existing images) |
| `docker compose build`                      | Build all images                       |
| `docker compose run --rm api composer test` | Run API tests                          |
| `docker compose run --rm web bun run test`  | Run web tests                          |
| `docker compose run --rm api composer lint` | Run API linters                        |
| `docker compose run --rm web bun run lint`  | Run web linter                         |

## Quick Start (docker)

Requires [Docker](https://docs.docker.com/get-docker/) with the Compose plugin.

```bash
git clone https://github.com/saeedhosan/sendocs.git
cd sendocs

cp -n .env.example .env          # Configure .env for all services
docker compose build             # Build images
docker compose run --rm migrate  # Run database migrations (API and AI; --api or --ai for one)
docker compose up -d             # Start all services
```

- Web: [http://localhost:3000](http://localhost:3000)
- API: [http://localhost:8000](http://localhost:8000)

Stop: `docker compose down`

## Running a Single Service

Dependencies start automatically:

```bash
docker compose up -d web    # web + api + database + object storage
docker compose up -d api    # api + database + object storage
```

## Tests and quality

```bash
docker compose run --rm test              # API, web, and AI suites
docker compose run --rm api composer test # API tests
docker compose run --rm web bun run test  # Web tests
docker compose run --rm ai bun run test   # AI tests
```

Individual steps:

| Surface | Command                  | Runs                        |
| :------ | :----------------------- | :-------------------------- |
| API     | `composer test:lint`     | Pint and Rector             |
| API     | `composer test:types`    | PHPStan                     |
| API     | `composer test:coverage` | Pest type coverage          |
| API     | `composer test:unit`     | Pest unit and feature tests |
| Web     | `bun run test:lint`      | TypeScript and ESLint       |
| Web     | `bun run test:unit`      | Vitest                      |
| Web     | `bun run test:e2e`       | Playwright, with axe        |
| AI      | `bun run test:types`     | TypeScript                  |
| AI      | `bun run test:lint`      | ESLint                      |
| AI      | `bun run test:unit`      | Vitest                      |

Key screens in the Playwright tests also call `expectAccessible(page)`, which fails on a serious or critical problem found by axe. Add it when a test reaches a new screen.

### Mutation tests

Mutation testing changes the code in small ways and checks that a test fails each time. It has its own workflow, `mutation.yml`, which runs weekly and when started by hand, and fails when fewer than 80% of the changes are noticed. To try a higher minimum, set it when you start the workflow, or locally with `MUTATION_MIN=90` in front of the command.

| Surface | Command                  | Code                                                             |
| :------ | :----------------------- | :--------------------------------------------------------------- |
| API     | `composer test:mutation` | Services for requests, client links, and billing (Pest, needs PCOV) |
| AI      | `bun run test:mutation`  | `app/services`, `app/actions`, and encryption (Stryker)          |

Both are slow, and AI can take hours. They run few tests at a time and aim to stay near 1 GB of memory, so the laptop stays usable. The AI sandbox is left out, as changing it would remove its own memory limits. There are no fuzz tests, as the risky parsers already run in a sandbox with limits, and their limits have boundary tests.

## Security checks

CI's `Scan` job runs these on every pull request and on `main`, each as its own step. Dependabot runs separately. All are free and need no account or key.

| Check    | Tool                            | Fails on                                                 |
| :------- | :------------------------------ | :------------------------------------------------------- |
| Code     | CodeQL (TypeScript, workflows)  | Any finding in a pull request                            |
| Secrets  | Gitleaks                        | A secret in any commit, even one removed later           |
| Packages | `composer audit`, `bun audit`   | A high or critical advisory in a locked package          |
| Config   | Trivy, Dockerfiles and Terraform | A high or critical misconfiguration                     |
| Images   | Trivy, in `build.yml` on `main` | A high or critical vulnerability that has a fix          |
| Updates  | Dependabot                      | Nothing; it opens pull requests for API security fixes   |

CodeQL can't read PHP, so the API's code is covered by PHPStan only.

Run the same checks locally before you push. This needs only Docker:

```bash
./scripts/scan.sh            # everything, for the API, web, and AI
./scripts/scan.sh packages   # only one: secrets, config, packages, or code
```

CI runs this script too, except for the code check, where it uses GitHub's CodeQL action with the same version and settings. The first local code check downloads CodeQL (about 700 MB) to `~/.cache/sendocs`. It reads all the code, while a pull request reports only the lines it changes. To fix a package, `bun audit fix` updates to the nearest safe versions.

### Repository settings

These live in GitHub, not in the code:

- **Settings > Rules > Protect main branch:** require the status checks `API`, `AI`, `Web`, and `Scan`, each from GitHub Actions. Don't require `CodeQL`: it appears only when CodeQL finds something, and a required check that never appears blocks the merge.
- **Settings > Advanced Security:** turn on Dependabot alerts and Dependabot security updates. Packages get no routine updates. Dependabot can't open security fixes for Bun, so for web and AI the `Scan` job's package check is the one that reports a problem. Keep the CodeQL default setup off, as GitHub then refuses the results from `ci.yml`.

### Exceptions

Fix a finding when a fix exists. Otherwise add the narrowest exception, with the reason and when to remove it in a comment or in the pull request:

- **Code:** exclude the rule in `.github/codeql.yml`. Dismissing the alert on GitHub doesn't clear the pull request check.
- **Secrets:** revoke the secret first. For a false positive, add its fingerprint to `.gitleaksignore`.
- **API packages:** add the advisory and its reason to `config.audit.ignore` in `api/composer.json`.
- **Config and images:** add the finding and a `statement` to `.trivyignore.yaml`.
- **Web and AI packages:** add `--ignore=<GHSA id>` to the audit in `scripts/scan.sh`.

## API contract

Edit the source in `api/docs/openapi/` (one file per area, shared components in `components/`). `/docs` and GitHub Pages load these files directly. Lint them with:

```bash
docker run --rm -v "$PWD/api/docs/openapi:/spec" redocly/cli:2.99.0 lint openapi.yml
```

## Running Without Docker

Requires a local FrankenPHP binary and PostgreSQL. Run the API, AI service, and web in separate shells. The AI service is internal to the Compose network in Docker; when run directly, its local development server listens on port 3001.

```bash
cd api
composer install
cp -n .env.example .env     # set DB_HOST=127.0.0.1
php artisan key:generate
php artisan migrate
php artisan octane:frankenphp --host=127.0.0.1 --port=8000
```

```bash
cd ai
bun install
cp -n .env.example .env     # AI database, provider, and keys
bun run db:migrate
bun run dev                 # http://127.0.0.1:3001
```

```bash
cd web
bun install
bun run dev                 # http://localhost:3000
```

The Vite dev server proxies `/api` and `/health` to `http://127.0.0.1:8000`, so the browser stays same-origin.

## Ports

| Service    | Port       |
| :--------- | :--------- |
| Web        | 3000       |
| API        | 8000       |
| AI (local development only) | 3001       |
| PostgreSQL | 5432       |
| RustFS     | 9000, 9001 |

Every published port binds to `127.0.0.1` unless `.env` says otherwise.
