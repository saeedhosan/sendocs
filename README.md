# Sendocs

Sendocs is an AI-enabled app that lets a professional collect documents from a client with one secure link. Clients upload without an account; owners track progress and download files. Built for accountants, consultants, freelancers, and lawyers.

Collecting documents over email means repeated chasing, unlabeled attachments, and files scattered across inboxes. Full CRM and onboarding suites are heavy when you only need a few files from one person.

This system does one job, one request, one link, one place for the files, with expiry, revocation, private storage, and validation handled correctly.

## Core features

- **AI Chat and MCP:** RAG chat with uploaded files, and MCP server with tools for the MCP clients.
- **Auth and Access:** authentication and access control for owner accounts.
- **Owner Dashboard:** list requests, view progress, revoke links, download files.
- **Document Requests:** Pro and Max receive monthly request quotas; Free available.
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
6. The owner can ask AI about an uploaded file and get an answer that cites its source.
7. The owner can connect over MCP to manage requests and read the files they allow.

## Live Preview

Try the live Sendocs preview at [sendocs.app](https://sendocs.app).

Demo credentials:

```txt
Email: alex@example.com
Password: alex7890
```

_ Use the demo credentials. Please avoid uploading sensitive or real client documents._

Browse the application's interface in the [screenshots](./docs/screenshots/).

## Architecture

The React (web) app and API are separate parts of the same repository. PostgreSQL stores application records; file contents are handled separately by the private object storage.

![Diagram](/docs/diagram/quick-flow.png)

## Engineering Highlights

**Reliable and safe AI**

- **Every answer shows its source:** every claim must cite a passage from the file. Claims without a valid citation are removed before the owner sees them.
- **Hybrid search in PostgreSQL:** vector and full-text results are merged, and exact values such as `INV-105` rank first. No separate vector database to run.
- **Tested like code:** 73 evaluation cases check retrieval, citations, and security on every pull request, using mock models. A separate command runs the same cases on real models.
- **Controlled spending:** daily budgets per owner and for the whole app, and every model call records its tokens and cost.
- **Safe access for AI apps:** an MCP server with 17 tools, OAuth with PKCE, and separate permissions for reading and changing data. An app can open a file only after the owner allows that file.

**Secure and reliable by design**

- **Magic links safe from database leaks:** only the SHA-256 hash of each 256-bit magic link is stored. Links expire and can be revoked at any time.
- **Private files:** uploads are validated, stored under random keys, and downloaded through signed links that last 5 minutes.
- **Deletes that finish:** a transactional outbox retries file and AI data deletion until it succeeds, even when storage or the AI service is down.
- **Rules in the database:** PostgreSQL constraints, transactions, and row locks protect data and quotas when requests arrive at the same time.

**Ready for production**

- **Checks before every merge:** tests, static analysis, accessibility, and scans for vulnerable code, leaked secrets, and risky packages. Weekly mutation tests check that the tests catch real mistakes in the core services.
- **Tested as it ships:** after each merge, a full user journey runs on the production Docker images. A version tag starts the release.

## Performance

**3,000 concurrent users · 30 minutes · 0% failures** on a single 4 vCPU / 16 GB server.

| Users                                                                | Throughput (min) | p95 latency (max) |
| -------------------------------------------------------------------- | ---------------: | ----------------: |
| [1k](https://github.com/saeedhosan/sendocs/actions/runs/45236907950) |        462 req/s |             2.2 s |
| [2k](https://github.com/saeedhosan/sendocs/actions/runs/45246296425) |        509 req/s |             4.6 s |
| [3k](https://github.com/saeedhosan/sendocs/actions/runs/46116819350) |        856 req/s |             4.0 s |

Worst result across 4 workloads / 7 routes (landing, login, client portal, owner portal), each a 30-minute k6 run with 0% failures. [Per-workload results](docs/performance.md)

**Before and after:** 500 users caused 30% failed logins; after the fixes, 3,000 users run with 0% failures.

## Documentation

- [AI](docs/ai.md) - RAG, MCP, tool calling and the AI service.
- [Design](docs/design.md) - system scope, data, architecture, deployment.
- [Decisions](docs/decisions.md) - architectural choices and their reasoning.
- [Performance](docs/performance.md) - recorded benchmark measurements.
- [Subscription](docs/subscription.md) - plans, quotas, billing, and subscription lifecycle.
- [Feature specs](docs/features/) - auth, account, document requests, magic links, dashboards, etc.
- [API reference](https://saeedhosan.github.io/sendocs/) - browse endpoints, schemas, and responses.
- [OpenAPI contract](api/docs/openapi/openapi.yml) - the source specification, one file per area.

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
- [Production](docs/production.md) (production images, deployment, and the optional cloud server)

### Testing

```bash
docker compose run --rm test              # Run both tests

# or
docker compose run --rm api composer test # Run API tests
docker compose run --rm web bun run test  # Run web tests
```

### License

**Sendocs** was created by **[Saeed Hosan](https://www.linkedin.com/in/saeedhosan)** under the **[MIT license](https://opensource.org/licenses/MIT)**.
