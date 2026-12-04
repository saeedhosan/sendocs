# Sendocs

Sendocs lets a professional collect documents from a client with one secure link. Clients upload without an account; owners track progress and download files. Built for accountants, consultants, freelancers, and lawyers.

Collecting documents over email means repeated chasing, unlabeled attachments, and files scattered across inboxes. Full CRM and onboarding suites are heavy when you only need a few files from one person.

This system does one job, one request, one link, one place for the files, with expiry, revocation, private storage, and validation handled correctly.

## What It Does

- **Auth and Access:** authentication and access control for owner accounts.
- **Owner Dashboard:** list requests, view progress, revoke links, download files.
- **Document Requests:** Free users get 5 lifetime request creations; Pro and Max receive monthly request quotas.
- **Secure Magic Link:** secure, expiring, revocable client access.
- **Progress Tracking:** derived from uploaded documents, never stored.
- **Client Portal:** clients view required items and upload files without an account.
- **Private Files:** validated uploads stored under random private keys.

## How it works

1. The owner creates a request with a list of required documents.
2. The API returns a magic link once. Only its hash is stored.
3. The client opens the link and uploads one file per item.
4. The API validates each file, stores it privately, and saves metadata in the database.
5. The owner sees progress and downloads files through short-lived signed URLs.

## Live Preview

Try the live Sendocs preview at [sendocs.saeedhosan.com](https://sendocs.saeedhosan.com/).

_This is a demo environment. Please avoid uploading sensitive or real client documents._

Demo credentials:

```txt
Email: alex@example.com
Password: alex7890
```

Browse the application's interface in the [screenshots](./docs/screenshots/).

## Architecture

The React (web) app and API are separate parts of the same repository. PostgreSQL stores application records; file contents are handled separately by the private object storage.

![Diagram](/docs/diagram/quick-flow.png)

## Engineering Highlights

- **Constraint-first database:** PostgreSQL enforces the invariants (one token hash, one item per position, cascading deletes); a request commits with its items and token in one transaction.
- **Hash-only magic links:** a 256-bit token stored as its SHA-256 hash, so a database leak yields no working links; expiry and revocation end a link with no background job.
- **Private-by-default files:** validated uploads stored under random keys; access is a 5-minute signed link, never a public path.
- **Transactional outbox:** the database and object store can't share a transaction, so object deletions are queued in PostgreSQL and retried with exponential backoff, avoiding blocked deletes and orphaned files.
- **Dev/prod parity:** one Compose file and multi-stage images run the same code everywhere; Vite and nginx proxy the API so sessions and CSRF match.
- **Automated quality gates:** CI runs Pest, PHPStan, Pint, Rector, Vitest, Playwright, ESLint, and tsc, then builds images and ships production on a version tag.

## Performance Metrics

The following results summarize 30-minute load tests at 1,000, 2,000, and 3,000 concurrent virtual users per workload. Each target links to its [GitHub Actions run](https://github.com/saeedhosan/sendocs/actions/runs/45236907950), [2k run](https://github.com/saeedhosan/sendocs/actions/runs/45246296425), or [3k run](https://github.com/saeedhosan/sendocs/actions/runs/46116819350).

| Workload | Target VUs | Throughput (RPS) | p95 latency | Failure rate |
| -------- | ---------: | ---------------: | ----------: | -----------: |
| Landing | [1,000](https://github.com/saeedhosan/sendocs/actions/runs/45236907950) | 14,268.05 | 76.18 ms | 0.00% |
| Landing | [2,000](https://github.com/saeedhosan/sendocs/actions/runs/45246296425) | 13,683.86 | 153.16 ms | 0.00% |
| Landing | [3,000](https://github.com/saeedhosan/sendocs/actions/runs/46116819350) | 13,396.87 | 235.00 ms | 0.00% |
| Authentication | [1,000](https://github.com/saeedhosan/sendocs/actions/runs/45236907950) | 975.29 | 758.59 ms | 0.00% |
| Authentication | [2,000](https://github.com/saeedhosan/sendocs/actions/runs/45246296425) | 509.42 | 4,630.31 ms | 0.00% |
| Authentication | [3,000](https://github.com/saeedhosan/sendocs/actions/runs/46116819350) | 952.13 | 3,640.88 ms | 0.00% |
| Client portal | [1,000](https://github.com/saeedhosan/sendocs/actions/runs/45236907950) | 560.46 | 1,134.49 ms | 0.00% |
| Client portal | [2,000](https://github.com/saeedhosan/sendocs/actions/runs/45246296425) | 940.00 | 1,439.84 ms | 0.00% |
| Client portal | [3,000](https://github.com/saeedhosan/sendocs/actions/runs/46116819350) | 928.82 | 2,955.77 ms | 0.00% |
| Owner portal | [1,000](https://github.com/saeedhosan/sendocs/actions/runs/45236907950) | 462.35 | 2,215.85 ms | 0.00% |
| Owner portal | [2,000](https://github.com/saeedhosan/sendocs/actions/runs/45246296425) | 862.43 | 2,401.90 ms | 0.00% |
| Owner portal | [3,000](https://github.com/saeedhosan/sendocs/actions/runs/46116819350) | 856.43 | 3,967.21 ms | 0.00% |

The 1k run used an AMD EPYC 7763 runner; the 2k and 3k runs used an AMD EPYC 9V45 runner. All runners had 4 vCPUs and 15.6 GiB RAM, so results should be interpreted with the hardware difference in mind. See [detailed performance results](docs/performance.md) for methodology and measurements.

## Documentation Guide

- [Design](docs/design.md) - system scope, data, architecture, deployment.
- [Subscription design](docs/subscription.md) - plans, quotas, billing, and subscription lifecycle.
- [Decisions](docs/decisions.md) - architectural choices and their reasoning.
- [Scalability](docs/scalability.md) - capacity targets, load-test, criteria, and requirements.
- [Performance results](docs/performance.md) - recorded benchmark measurements.
- [Frontend](docs/frontend.md) - shared React rendering and data handling.
- [Feature specs](docs/features/) - auth, account, document requests, magic links, dashboards, etc.
- [API reference](https://saeedhosan.github.io/sendocs/) - browse endpoints, schemas, and responses.
- [OpenAPI contract](api/docs/openapi.yaml) - the source specification used to generate the reference.

## Tech Stack

| Layer              | Technologies                                    |
| ------------------ | ----------------------------------------------- |
| **API / Backend**  | Laravel 13, PHP 8.4, RESTful Architecture       |
| **Web / Frontend** | React, TypeScript, Vite, Shadcn UI              |
| **Database**       | PostgreSQL                                      |
| **Services**       | Docker Compose, S3-compatible object storage    |
| **Automation**     | GitHub Actions (testing, linting, image builds) |

## Quick Start

Requires [Docker](https://docs.docker.com/get-docker/) with the Compose plugin.

```bash
git clone https://github.com/saeedhosan/sendocs.git
cd sendocs

cp -n .env.example .env          # Configure .env for all services
docker compose build             # Build all images
docker compose run --rm migrate  # Run database migrations
docker compose up -d             # Start all services
```

- Web: [http://localhost:3000](http://localhost:3000)
- API: [http://localhost:8000](http://localhost:8000)

Stop: `docker compose down`

Full guides:

- [Development](docs/development.md) (single service, without Docker, per-surface commands)
- [Production](docs/production.md) (production images and deployment)

### Testing

```bash
docker compose run --rm test              # Run both tests

# or
docker compose run --rm api composer test # Run API tests
docker compose run --rm web bun run test  # Run web tests
```

### License

**Sendocs** was created by **[Saeed Hosan](https://www.linkedin.com/in/saeedhosan)** under the **[MIT license](https://opensource.org/licenses/MIT)**.
