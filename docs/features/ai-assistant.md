# AI Assistant - Technical Design

The AI assistant lets an owner ask a question about one request's uploaded files and get a streamed answer that cites the file and page it came from. It answers only from that request's files and says so when they do not hold the answer.

> References: docs/features/document-requests.md, docs/features/owner-dashboard.md, docs/features/auth-and-access.md, docs/subscription.md, docs/decisions.md (TD-011), issue #188

## Scope

### In Scope

- Ingesting uploaded files: extract text, chunk, embed, store.
- Per-document ingestion status.
- Asking a question about one request, with a streamed, cited answer.
- A fixed "not found" answer instead of a guess.
- Deleting chunks with their document or request.
- The internal AI service and how the API calls it.

### Out of Scope

- Question quotas per plan covered by subscription.md.
- Upload validation, storage, and signed URLs covered by document-requests.md.
- Request detail layout outside the panel covered by owner-dashboard.md.
- Sessions and CSRF covered by auth-and-access.md.
- Any AI access from the client portal.
- Questions across several requests, stored history, and follow-up memory.
- OCR for scanned files in the first version.
- Summaries, extraction to forms, or any AI write action.

## UX and UI

**Routes**

- None of its own; the "Ask AI" panel lives on `/requests/{id}`.

**User Flow**

```text
Client Uploads a File
  |
API Queues Ingestion
  |
AI Service Extracts, Chunks, and Embeds
  |
Item Shows "Ready for questions"
  |
Owner Asks in "Ask AI"
  |
Answer Streams In with Citations
  |
Owner Opens a Cited File Through Its Signed URL
```

**Foundation Screens**

- "Ask AI" panel: one text field, a send button, and the streamed answer.
- Citation list: item label, file name, and page.
- Per-item badge: processing, ready, failed, or not supported.

**Discovery Screens**

- Nothing uploaded: panel disabled.
- Some files processing: panel open, with a note that they are not searched yet.
- Not in the files: "I couldn't find this in the uploaded files".
- Quota used up: message linking to `/account/billing`.
- AI unavailable: error with retry; the rest of the page still works.

## Data Design

**document_chunks**

| Column        | Type          | Key / Constraint             | Purpose                        |
| ------------- | ------------- | ---------------------------- | ------------------------------ |
| `id`          | `UUID`        | `PK`                         | Chunk identifier.              |
| `document_id` | `UUID`        | `FK > documents.id`, cascade | Source document.               |
| `request_id`  | `UUID`        | `FK > document_requests.id`  | Search scope.                  |
| `owner_id`    | `UUID`        | `FK > users.id`              | Isolation scope.               |
| `position`    | `INTEGER`     | `NOT NULL`                   | Order within the document.     |
| `page`        | `INTEGER`     | nullable                     | Source page; null if no pages. |
| `content`     | `TEXT`        | `NOT NULL`                   | Chunk text.                    |
| `token_count` | `INTEGER`     | `NOT NULL`                   | Context budgeting.             |
| `embedding`   | `VECTOR(n)`   | `NOT NULL`                   | `n` fixed by the migration.    |
| `created_at`  | `TIMESTAMPTZ` | `NOT NULL`                   | Ingestion time.                |

**document_ingestions**

| Column        | Type          | Key / Constraint                   | Purpose                                                    |
| ------------- | ------------- | ---------------------------------- | ---------------------------------------------------------- |
| `document_id` | `UUID`        | `PK`, `FK > documents.id`, cascade | One state per document.                                    |
| `status`      | `VARCHAR 20`  | `NOT NULL`                         | `pending`, `processing`, `ready`, `failed`, `unsupported`. |
| `error_code`  | `VARCHAR 50`  | nullable                           | Why it failed or is unsupported.                           |
| `attempts`    | `SMALLINT`    | `NOT NULL`                         | Job attempts.                                              |
| `updated_at`  | `TIMESTAMPTZ` | `NOT NULL`                         | Last change.                                               |

**Indexes:**

- `document_chunks (request_id, owner_id)` - every search filters on both
- `document_chunks (document_id, position)` unique - idempotent re-ingestion

**Rules:**

- Laravel migrations own both tables and enable the `vector` extension.
- The `pgsql` image moves to PostgreSQL 17 with `pgvector`.
- Cascading foreign keys delete chunks with their document or request.
- The AI service's database role can read and write `document_chunks` only.
- No questions or answers are stored.

## API Design

### Owner Endpoints

**POST /api/v1/requests/{id}/questions** - Ask a question and stream the answer.

- **Payload:** `question` (1 to 500 characters); session cookie plus CSRF header
- **Response:** `200` - `text/event-stream`
- **Failure:** `401`, `403`, `404`, `409`, `422`, `429`, `503` - see Error Handling

**GET /api/v1/requests/{id}** - Existing; each item with a document gains `qaStatus`.

**Stream Events**

| Event      | Data                                           | When                        |
| ---------- | ---------------------------------------------- | --------------------------- |
| `citation` | `{ n, itemId, itemLabel, originalName, page }` | Before the first token.     |
| `token`    | `{ text }`                                     | As the answer is generated. |
| `done`     | `{ found, citations }`                         | Once, at the end.           |
| `error`    | `{ error: { code, message } }`                 | Failure mid-stream.         |

- Errors before the first byte use the normal envelope and status.
- `found: false` means the fixed "not found" text and no citations.
- No storage key, signed URL, chunk id, or owner id appears in any event.

### API Gateway

The Laravel API is the only way into the AI service. The browser talks to `/api`; the API talks to the AI service on the internal network.

```text
Browser (web)
  |  /api/v1/requests/{id}/questions  (session cookie + CSRF, same origin)
nginx / Vite proxy
  |
Laravel API (gateway)
  |  http://ai:PORT/v1/answer  (Bearer AI_SERVICE_TOKEN, internal network)
AI Service
  |
PostgreSQL (pgvector) and LLM provider
```

**What the Gateway Does**

- **Authenticate** - session and CSRF, as in auth-and-access.md.
- **Authorize** - the caller owns the request, else 404.
- **Limit** - readiness check, plan quota, and rate limit before any AI call.
- **Scope** - sends `requestId` and the session's `ownerId`; never trusts ids from the browser body.
- **Sign** - adds `AI_SERVICE_TOKEN`; the browser never holds it.
- **Relay** - streams events through, mapping `documentId` to item label and file name.
- **Translate errors** - AI service failures become the standard envelope (`503 ai_unavailable`).
- **Time out** - caps connect and total stream time, and closes upstream when the browser leaves.

**What the Browser Never Sees**

- The AI service URL, port, or token.
- The provider key, model names, or raw chunk text beyond the answer.
- Any route other than `/api`; no proxy rule points at the AI service.

### Internal AI Service

Called only by the API gateway, at `AI_SERVICE_URL`, with `Authorization: Bearer <AI_SERVICE_TOKEN>`.

| Endpoint          | Payload                                                         | Response                                       |
| ----------------- | --------------------------------------------------------------- | ---------------------------------------------- |
| `POST /v1/ingest` | `documentId`, `requestId`, `ownerId`, `mimeType`, `downloadUrl` | `{ status: ready \| unsupported, chunks }`     |
| `POST /v1/answer` | `requestId`, `ownerId`, `question`                              | `text/event-stream`, citations by `documentId` |
| `GET /health`     | none                                                            | `200`                                          |

### Core Components

**API (Laravel)**

- **QuestionController** - `store(Request $r, string $id): StreamedResponse`
- **QuestionService** - authorize, check readiness and quota, relay the stream.
- **AiServiceClient** - `ingest(Document $d, string $url)`, `answer(DocumentRequest $r, string $q)`
- **IngestDocumentJob** - runs on the `ai` queue; `failed()` marks the ingestion `failed`.
- **CitationMapper** - maps `documentId` to item label and file name.

**AI Service (TypeScript)**

- **Extractor** - `extract(stream, mimeType): Promise<Page[]>`
- **Chunker** - `chunk(pages): Chunk[]`
- **EmbeddingProvider / ChatProvider** - provider interfaces; OpenAI first.
- **ChunkStore** - `replace(documentId, chunks)`, `search(requestId, ownerId, vector, k)`
- **Answerer** - builds the prompt, streams the answer, checks citations.

## Low-Level Design

**Ingestion**

- The upload transaction inserts a `pending` ingestion row; the job is dispatched after commit.
- The job sends a fresh signed URL, never a storage key or credential.
- Extraction: PDF text by page; DOCX and TXT as plain text; XLSX and CSV as rows.
- Images and PDFs with no text layer are `unsupported`; empty text is `unsupported` (`no_text`).
- Chunks are about 800 tokens with 100 overlap and never cross a page.
- Re-ingestion replaces a document's chunks in one transaction.
- A document deleted mid-job fails the foreign key, and the job ends quietly.
- Provider failures retry 3 times with backoff, then `failed`.

**Asking**

- The API checks session, CSRF, and ownership (404 otherwise).
- It requires at least one `ready` document, then the question quota.
- Expired or revoked requests can still be asked about.
- If the browser disconnects, the API closes the upstream stream.

**Retrieval**

- The question is embedded with the chunk model.
- Search filters on `request_id` and `owner_id`, ranks by cosine distance, keeps the top 8.
- Hits below a similarity floor are dropped; none left means "not found" with no chat call.

**Answering**

- The prompt says: answer only from the numbered excerpts, cite as `[n]`, or say "not found".
- Excerpts are passed as quoted data; the model has no tools.
- Citation numbers with no matching excerpt are dropped.

**Streaming**

- Server-Sent Events from AI service to API to browser.
- The route sends `X-Accel-Buffering: no` and `Cache-Control: no-cache`.
- The existing `/api` proxy is reused; the AI service gets no proxy route.

## Trade-offs

**Separate Node.js Service**

- Benefit: mature AI tooling, and slow calls stay off Octane workers.
- Cost: one more service and CI suite.
- Alternative: Laravel only, rejected (TD-011).

**pgvector in the Existing Database**

- Benefit: no new datastore; deletion is a cascade.
- Cost: embeddings grow the main database.
- Alternative: a hosted vector database, rejected because isolation and deletion would span two systems.

**Exact Search, No Vector Index**

- Benefit: exact results, filtered to one small request before ranking.
- Cost: scales with chunks per request.
- Alternative: HNSW, deferred until needed.

**Ingest on Upload**

- Benefit: fast first answers.
- Cost: embedding files no one asks about.
- Alternative: lazy ingestion, rejected as too slow.

**Stateless Questions**

- Benefit: no sensitive answers at rest.
- Cost: no history or follow-ups.

## Security

- **Isolation** - every search filters on `request_id` and `owner_id`; the owner id comes from the session.
- **Not found** - another owner's request returns 404, like a missing id.
- **Network** - the AI service has no published port or proxy route, and checks `AI_SERVICE_TOKEN`.
- **Secrets** - the provider key lives only in the AI service env.
- **Database** - the AI service role cannot read users, sessions, tokens, or documents.
- **Untrusted files** - client text may contain prompt injection; the model has no tools, the answer renders as escaped plain text, and the API rebuilds citations from its own rows.
- **Provider** - file text is sent only to embed and to answer; retention follows the provider's API terms, stated on the panel.
- **Logging** - no questions, answers, chunk text, or signed URLs.
- **Portal** - has no route to the assistant.

## Performance

- **Ingestion** - off the request path on its own `ai` queue.
- **Embeddings** - batched per document.
- **Search** - one filtered query over one request's chunks.
- **Context** - at most 8 excerpts.
- **Not found** - skips the chat model.

## Error Handling

| Status | Code                       | Cause                                      |
| ------ | -------------------------- | ------------------------------------------ |
| `401`  | `unauthenticated`          | Missing or expired session.                |
| `403`  | `csrf_failed`              | Missing or mismatched CSRF token.          |
| `404`  | `not_found`                | Request missing or owned by another owner. |
| `409`  | `qa_not_ready`             | No `ready` document yet.                   |
| `409`  | `question_quota_exhausted` | Plan quota used up (subscription.md).      |
| `422`  | `validation_failed`        | Question empty or over 500 characters.     |
| `429`  | `rate_limited`             | Over 10 questions per minute; Retry-After. |
| `503`  | `ai_unavailable`           | AI service or provider down.               |
| `500`  | `internal_error`           | Unexpected failure, with a correlation id. |

- A mid-stream failure keeps the partial answer, marked incomplete.
- A failed question does not consume quota.
- A failed ingestion never fails the upload; other files stay searchable.

## Testing

**Unit Tests (Vitest)**

- Chunker keeps pages, never crosses one, and renumbers from 1.
- Extractor handles text PDFs and returns `unsupported` for scans.
- Search always applies both scope filters.
- Low-similarity hits return "not found" with no chat call.
- Unknown citation numbers are dropped; providers are faked.

**Feature Tests (Pest)**

- Upload creates a `pending` ingestion and dispatches the job after commit.
- The job records `ready`, `unsupported`, or `failed`.
- Another owner's request returns 404.
- No ready document returns 409; a bad question returns 422; the 11th per minute returns 429.
- AI outage returns 503 in the envelope.
- Citations carry no storage key or URL.
- Deleting a document or request removes its chunks.
- Two owners with identical files never retrieve each other's chunks.

**End-to-End Tests (Playwright)**

- Upload a PDF, wait for ready, ask a known question, open the cited file.
- A question with no answer shows "not found".
- The portal shows no trace of the feature.

**Quality Set**

- Fixed files and questions with known answers check grounding, run on demand.

## Development

**Implementation**

- **Project Setup** - Create `ai/` with Fastify, strict TypeScript, ESLint, Vitest, Dockerfile, and `GET /health`.
- **Compose and CI** - Add the internal `ai` service, the `pgvector` image, env keys, and an `ai` CI job.
- **Schema** - Enable `vector` and add `document_chunks` and `document_ingestions` migrations.
- **Providers** - Define embedding and chat interfaces, with OpenAI as the first driver.
- **Ingestion** - Queue `IngestDocumentJob` after upload, then extract, chunk, embed, and store.
- **Ingestion Status** - Track each document's state and expose `qaStatus` on the request detail.
- **Retrieval** - Search chunks scoped by request and owner, with a similarity floor.
- **Answering** - Stream a cited answer, or the fixed "not found" answer.
- **Question API** - Add `POST /api/v1/requests/{id}/questions`, relay the stream, and update `openapi.yaml`.
- **Ask AI Panel** - Build the panel, streamed answer, citations, and ingestion badges.
- **Limits** - Add question quotas to subscription.md and the per-minute rate limit.
- **Quality** - Add the known-answer question set and the isolation tests.

**Project Structure**

```text
/
├── ai/                         # AI service (Node.js + TypeScript, Fastify)
│   ├── src/
│   │   ├── server.ts           # App bootstrap, service-token check, route registration
│   │   ├── config.ts           # Env loading and validation at startup
│   │   ├── contracts/          # EmbeddingProvider, ChatProvider, ChunkStore interfaces
│   │   ├── providers/          # OpenAI implementation of the provider contracts
│   │   ├── ingestion/          # Extractor and Chunker
│   │   ├── retrieval/          # pgvector ChunkStore and scoped search
│   │   ├── answering/          # Answerer, prompt, and citation check
│   │   ├── routes/             # health, ingest, and answer handlers
│   │   └── support/            # Shared helpers: logging, SSE writer, errors
│   ├── tests/
│   │   ├── unit/               # Chunker, Extractor, Answerer
│   │   ├── integration/        # Routes against a real pgvector database
│   │   └── fixtures/           # Sample PDF, DOCX, XLSX, and scanned image
│   ├── Dockerfile              # Development and production images
│   ├── CLAUDE.md               # Rules for this service
│   └── package.json
├── api/
│   ├── app/Assistant/
│   │   ├── Controllers/        # QuestionController
│   │   ├── Services/           # QuestionService, AiServiceClient, CitationMapper
│   │   └── Jobs/               # IngestDocumentJob
│   ├── database/migrations/    # vector extension, document_chunks, document_ingestions
│   └── tests/                  # Feature/Assistant and Unit/Assistant
├── web/src/features/assistant/ # Ask AI panel, stream client, and citation list
├── compose.yaml                # Internal ai service; pgsql with pgvector
└── .env.example                # AI_SERVICE_URL, AI_SERVICE_TOKEN, provider key for ai only
```

**Rules**

- Each step ships as a small PR that references #188.
- `web/` calls `/api` only, never the AI service.
- API changes update this doc and `openapi.yaml` in the same PR.
- Decided questions move out of Open Questions into their owning section.

## Open Questions

**OCR**

- Open: add OCR for scans in the first version?
- Option: Text-only first.
- Option: OCR now.

**Models and Cost**

- Open: which embedding and chat models, at what cost per question?
- Option: Small models first, measured on the quality set.
- Option: Larger models for paid plans only.

**Chunk Retention**

- Open: delete chunks when a request expires?
- Option: Keep them with the document.
- Option: Delete at expiry, re-ingest on demand.

**Plan Access**

- Open: is the assistant on Free?
- Option: Small Free quota.
- Option: Pro and Max only.

**Conversation History**

- Open: keep past answers per request?
- Option: Stay stateless.
- Option: Store with a retention limit.
