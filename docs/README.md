# Sendocs

A document request service for client onboarding. One secure link lets a client upload documents without an account, and gives the owner one place to track progress and download files.

## Product Information

- **Name**: Sendocs
- **Title**: Client Document Collection
- **Slug**: sendocs
- **Description**: A secure document request service for client onboarding.
- **Short description**: Collect client documents with one secure link.
- **Tags**: SaaS, docs collect, client onboarding,

## Documentations

Design docs live in `docs/`. Each feature has one doc and one owner, so rules are not duplicated.

| Doc                                                     | Owns                                                          |
| ------------------------------------------------------- | ------------------------------------------------------------- |
| [`design.md`](design.md)                                | System scope, data layer, architecture, deploy, and release   |
| [`auth-and-access.md`](features/auth-and-access.md)     | Owner sessions, cookies, CSRF, passwords, and isolation       |
| [`document-requests.md`](features/document-requests.md) | Request schema, API, file validation, and storage             |
| [`secure-magic-link.md`](features/secure-magic-link.md) | Token generation, validation, expiry, revocation, and leakage |
| [`progress-tracking.md`](features/progress-tracking.md) | Derived progress and why it is never stored                   |
| [`owner-dashboard.md`](features/owner-dashboard.md)     | Owner screens, states, and interactions                       |
| [`owner-account.md`](features/owner-account.md)         | Owner account page and display name                           |
| [`client-portal.md`](features/client-portal.md)         | Client screens, uploads, and untrusted rendering              |
| [`ask-ai.md`](ask-ai.md)                                | Current document Q&A, ingestion, retrieval, and the AI service |
| [`ai.md`](ai.md)                                        | AI architecture, orchestrator, RAG, tools, and MCP direction  |
| [`subscription.md`](subscription.md)                    | Plans, quotas, billing, and subscription lifecycle            |
| [`frontend.md`](frontend.md)                            | Shared React rendering, loading, and data handling            |
| [`development.md`](development.md)                      | Repository layout, containers, and local commands             |
| [`openapi.yml`](../api/docs/openapi/openapi.yml)        | HTTP contract: endpoints, bodies, responses, and limits       |
| [`decisions.md`](decisions.md)                          | Architectural decisions and their reasoning                   |

## Conventions

- One doc per feature; each doc owns its rules.
- Shared numbers have one owner.
- Undecided items stay in Open Questions.
- Stack choices go in `docs/decisions.md`.
- API changes update the owning doc and `api/docs/openapi/`.
- Decisions link to feature docs and do not duplicate their rules.
