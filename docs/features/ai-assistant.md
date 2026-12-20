# AI Assistant - Technical Design

The AI assistant lets an owner ask a question about one request's uploaded files and get a streamed answer that cites the file and page it came from. Answers come only from that request's files, and when the files do not hold the answer, the answer says so. This document covers ingestion, retrieval, answering, the internal AI service, and its limits. Plan quotas live in subscription.md.

> References: docs/features/document-requests.md, docs/features/owner-dashboard.md, docs/features/auth-and-access.md, docs/subscription.md, docs/decisions.md (TD-011), GitHub issue #188

## Scope

### In Scope

- Ingesting an uploaded document: text extraction, chunking, embeddings, and storage.
- Per-document ingestion status shown to the owner.
- Asking a question about one request and streaming the answer.
- Citations that point to the file and page used.
- A "not found in the files" answer instead of a guess.
- Deleting chunks together with their document or request.
- The internal AI service, its endpoints, and how the API calls it.
- Isolation: one owner's files never reach another owner's answer.

### Out of Scope

- Question quotas per plan covered by subscription.md.
- Upload validation, storage keys, and signed URLs covered by document-requests.md.
- Request detail screen layout outside the "Ask AI" panel covered by owner-dashboard.md.
- Sessions, cookies, and CSRF covered by auth-and-access.md.
- Any AI access from the client portal; clients never see or call it.
- Questions across several requests at once.
- Stored conversation history and follow-up questions with memory.
- OCR for scanned PDFs and photos in the first version (see Open Questions).
- Summaries, data extraction to forms, or any AI write action.

## UX and UI

**Routes**

- None of its own; the panel lives on `/requests/{id}`, owned by owner-dashboard.md.

**User Flow**

Ingestion after upload:

```text
Client Uploads One File
  |
API Confirms Upload and Queues Ingestion
  |
AI Service Extracts, Chunks, and Embeds the File
  |
Item Shows "Ready for questions"
```

Asking a question:

```text
Owner Opens a Request
  |
Types a Question in "Ask AI"
  |
Answer Streams In
  |
Owner Opens a Cited File Through Its Signed URL
```

**Foundation Screens**

- "Ask AI" panel: one text field, a send button, and the streamed answer below it.
- Citation list under each answer: item label, file name, and page.
- Per-item ingestion badge: processing, ready, failed, or not supported.

**Navigation Screens**

- A citation opens the same signed download the item row already uses.
- No separate AI page; the panel stays on the request detail.

**Discovery Screens**

- Nothing uploaded yet: panel disabled with "Questions open once a file is uploaded".
- Files still processing: panel open, with a note that some files are not searched yet.
- Answer not in the files: plain "I couldn't find this in the uploaded files".
- File not supported (scanned image): badge explains it cannot be searched yet.
- Question quota used up: message with a link to `/account/billing`.
- AI service unavailable: error with a retry action; the rest of the page still works.

## Data Design

**document_chunks**

| Column        | Type          | Key / Constraint             | Purpose                                    |
| ------------- | ------------- | ---------------------------- | ------------------------------------------ |
| `id`          | `UUID`        | `PK`                         | Chunk identifier.                          |
| `document_id` | `UUID`        | `FK > documents.id`, cascade | Source document.                           |
| `request_id`  | `UUID`        | `FK > document_requests.id`  | Search scope, copied for the filter.       |
| `owner_id`    | `UUID`        | `FK > users.id`              | Second search scope, copied for isolation. |
| `position`    | `INTEGER`     | `NOT NULL`                   | Order within the document, from 1.         |
| `page`        | `INTEGER`     | nullable                     | Source page; null for files without pages. |
| `content`     | `TEXT`        | `NOT NULL`                   | Extracted chunk text.                      |
| `token_count` | `INTEGER`     | `NOT NULL`                   | Size used for context budgeting.           |
| `embedding`   | `VECTOR(n)`   | `NOT NULL`                   | Embedding; `n` is fixed by the migration.  |
| `created_at`  | `TIMESTAMPTZ` | `NOT NULL`                   | Ingestion time.                            |

**document_ingestions**

| Column        | Type          | Key / Constraint                   | Purpose                                                    |
| ------------- | ------------- | ---------------------------------- | ---------------------------------------------------------- |
| `document_id` | `UUID`        | `PK`, `FK > documents.id`, cascade | One ingestion state per document.                          |
| `status`      | `VARCHAR 20`  | `NOT NULL`                         | `pending`, `processing`, `ready`, `failed`, `unsupported`. |
| `error_code`  | `VARCHAR 50`  | nullable                           | Why it failed or is unsupported.                           |
| `attempts`    | `SMALLINT`    | `NOT NULL`                         | Job attempts so far.                                       |
| `updated_at`  | `TIMESTAMPTZ` | `NOT NULL`                         | Last status change.                                        |

**Indexes:**

- `document_chunks (request_id, owner_id)` - every search filters on both
- `document_chunks (document_id, position)` unique - idempotent re-ingestion
- No approximate vector index in the first version (see Trade-offs)

**Relationships:**

- `documents` **1:N** `document_chunks`
- `documents` **1:1** `document_ingestions`

**Rules:**

- Laravel migrations own both tables and enable the `vector` extension.
- The `pgsql` image changes from `postgres:17-alpine` to a PostgreSQL 17 image with `pgvector`.
- Both foreign keys cascade, so the existing document and request deletion removes chunks with no extra code.
- Ingestion status is stored because it is the state of a background job, not a value derivable from other rows.
- No question or answer text is stored.

> The AI service connects with its own database role that can read and write `document_chunks` and nothing else. The API owns `document_ingestions`.

## API Design

### Owner Endpoints

**POST /api/v1/requests/{id}/questions** - Ask a question and stream the answer.

- **Payload:** `question` (trimmed, 1 to 500 characters); session cookie plus CSRF header
- **Response:** `200` - `text/event-stream` with `citation`, `token`, `done`, and `error` events
- **Failure:** `401` - no valid session
- **Failure:** `403` - CSRF failed
- **Failure:** `404` - not found, or owned by another owner
- **Failure:** `409` - no ready document yet (`qa_not_ready`), or question quota used up (`question_quota_exhausted`)
- **Failure:** `422` - question empty or too long
- **Failure:** `429` - rate limited (10 per minute per owner)
- **Failure:** `503` - AI service unavailable (`ai_unavailable`)

**GET /api/v1/requests/{id}** - Existing endpoint, owned by document-requests.md.

- **Addition:** each item with a document gains `qaStatus`: `pending`, `processing`, `ready`, `failed`, or `unsupported`.

**Stream Events**

| Event      | Data                                           | When                                    |
| ---------- | ---------------------------------------------- | --------------------------------------- |
| `citation` | `{ n, itemId, itemLabel, originalName, page }` | Before the first token, one per source. |
| `token`    | `{ text }`                                     | As the model produces text.             |
| `done`     | `{ found, citations: [n...] }`                 | Once, at the end.                       |
| `error`    | `{ error: { code, message } }`                 | Failure after the stream started.       |

**What the Stream Guarantees**

- Errors before the first byte use the normal JSON envelope and status code.
- Errors after the first byte arrive as one `error` event, then the stream closes.
- `found: false` means the answer is the fixed "not found" text, with no citations.
- A citation number in the text always has a matching `citation` event.
- No storage key, signed URL, chunk id, or owner id appears in any event.

### Internal AI Service

Reachable only on the internal Docker network at `AI_SERVICE_URL`. Every call carries `Authorization: Bearer <AI_SERVICE_TOKEN>`.

**POST /v1/ingest** - Extract, chunk, embed, and store one document.

- **Payload:** `documentId`, `requestId`, `ownerId`, `mimeType`, `downloadUrl` (a fresh signed URL)
- **Response:** `200` - `{ status: "ready", chunks }` or `{ status: "unsupported", reason }`
- **Failure:** `422` - unreadable or empty file; `502` - provider failure (retryable)

**POST /v1/answer** - Retrieve and answer for one request.

- **Payload:** `requestId`, `ownerId`, `question`
- **Response:** `200` - `text/event-stream` with the events above, citations keyed by `documentId`
- **Failure:** `502` - provider failure; `401` - bad service token

**GET /health** - Liveness for compose and CI.

### Core Components

**API (Laravel)**

**QuestionController** - Owner question endpoint, validation, and stream relay.

- `store(Request $r, string $id): StreamedResponse`

**QuestionService** - Authorize, check readiness and quota, call the AI service.

- `ask(User $u, string $requestId, string $question): Generator`
- `assertReady(DocumentRequest $r): void` - `409 qa_not_ready` when no document is ready

**AiServiceClient** - The only code that talks to the AI service.

- `ingest(Document $d, string $signedUrl): IngestResult`
- `answer(DocumentRequest $r, string $question): Generator` - yields parsed stream events

**IngestDocumentJob** - Queued after an upload commits, on the `ai` queue.

- `handle(AiServiceClient $c, DocumentService $docs): void`
- `failed(Throwable $e): void` - marks the ingestion `failed`

**CitationMapper** - Turn AI service citations into owner-facing ones.

- `map(array $citations, DocumentRequest $r): array` - `documentId` to item label and file name

**AI Service (Node.js + TypeScript)**

**Extractor** - Text per page from a downloaded file.

- `extract(stream: Readable, mimeType: string): Promise<Page[]>`

**Chunker** - Split pages into overlapping chunks that keep their page number.

- `chunk(pages: Page[]): Chunk[]`

**EmbeddingProvider / ChatProvider** - Provider interfaces; OpenAI is the first implementation.

- `embed(texts: string[]): Promise<number[][]>`
- `stream(messages: Message[]): AsyncIterable<string>`

**ChunkStore** - `pgvector` reads and writes, always scoped.

- `replace(documentId: string, chunks: EmbeddedChunk[]): Promise<void>`
- `search(requestId: string, ownerId: string, vector: number[], k: number): Promise<Hit[]>`

**Answerer** - Build the prompt, stream the answer, check citations.

- `answer(requestId: string, ownerId: string, question: string): AsyncIterable<Event>`

## Low-Level Design

**Triggering Ingestion**

- The upload path inserts a `pending` ingestion row in the same transaction as the document.
- `IngestDocumentJob` is dispatched after commit, so it never sees an uncommitted document.
- The job runs on its own `ai` queue, so slow ingestion never delays account email.
- The job creates a fresh signed URL, with the TTL owned by document-requests.md.
- The AI service gets that URL, never a storage key, bucket name, or credential.

**Extraction**

- PDF: text layer, page by page.
- DOCX and TXT: plain text, no pages.
- XLSX and CSV: rows rendered as text, one sheet at a time.
- JPEG, PNG, and PDFs with no text layer: `unsupported` until OCR is decided.
- An empty result is `unsupported` with `error_code = no_text`, not a failure.

**Chunking**

- About 800 tokens per chunk with about 100 tokens of overlap.
- Chunks never cross a page boundary, so each one has a single page.
- Position is renumbered from 1 per document.

**Storing Chunks**

- Re-ingestion deletes and inserts a document's chunks in one transaction.
- If the document was deleted meanwhile, the foreign key insert fails and the job ends quietly.
- `request_id` and `owner_id` are copied from the job payload and checked against the document row.

**Retries**

- Provider and network failures retry 3 times with exponential backoff.
- `unsupported` and `422` results do not retry.
- After the last attempt the status is `failed`; the owner can still ask about the other files.

**Asking a Question**

- The API checks the session, CSRF, and that the caller owns the request (404 otherwise).
- It checks at least one document is `ready`, then the plan's question quota.
- It calls `/v1/answer` and relays each event as it arrives, mapping citations on the way.
- Expired or revoked requests can still be asked about, because the owner can still read their files.

**Retrieval**

- The question is embedded with the same model as the chunks.
- Search filters on `request_id` and `owner_id`, then orders by cosine distance, top 8.
- Hits below a similarity floor are dropped.
- If nothing remains, the service returns the "not found" answer without calling the chat model.

**Answering**

- The prompt says: answer only from the numbered excerpts, cite them as `[n]`, and say "not found" otherwise.
- Excerpts are wrapped as quoted data, separate from the instructions.
- The chat model has no tools, so a document cannot make it take an action.
- After the stream ends, citation numbers that match no excerpt are dropped from `done`.

**Streaming Through One Origin**

- AI service to API, and API to browser, both use Server-Sent Events.
- The question route sends `X-Accel-Buffering: no` and `Cache-Control: no-cache`.
- nginx and Vite already proxy `/api`; no new proxy route is added for the AI service.
- If the browser disconnects, the API closes its upstream stream to stop paying for tokens.

**Deletion**

- Deleting a document or request cascades to its chunks and ingestion row.
- Nothing extra is needed in the deletion outbox, because chunks live in PostgreSQL, not in object storage.

## Trade-offs

**Separate Node.js Service**

- Benefit: the AI ecosystem (extractors, SDKs, streaming) is strongest in TypeScript, and AI load stays off the API workers.
- Cost: one more service, Dockerfile, and CI suite.
- Alternative: doing it in Laravel, rejected to keep long-running AI calls out of Octane workers (TD-011).

**pgvector in the Existing Database**

- Benefit: no new datastore, and deletion is a cascading foreign key.
- Cost: embeddings add rows and disk to the main database.
- Alternative: a hosted vector database, rejected because deletion and isolation would span two systems.

**Exact Search, No Vector Index**

- Benefit: exact results, and the filter on one request is applied before ranking.
- Cost: cost grows with chunks per request, not overall, and requests are small.
- Alternative: an HNSW index, deferred because filtered ANN search can miss rows and is not needed yet.

**Ingest on Upload, Not on First Question**

- Benefit: questions are fast and never wait for extraction.
- Cost: embedding cost is paid for files no one asks about.
- Alternative: lazy ingestion, rejected because the first answer would take too long.

**No Stored Questions or Answers**

- Benefit: less sensitive data at rest and no retention policy to define.
- Cost: no history, and no follow-up questions with context.
- Alternative: a conversation table, left as an open question.

**Fixed "Not Found" Answer**

- Benefit: an empty search never reaches the model, so it cannot guess.
- Cost: a badly worded question can miss an answer that is there.

## Security

**Isolation**

- Every search filters on both `request_id` and `owner_id`; neither alone is trusted.
- The API passes the owner id from the session, never from the payload.
- Another owner's request returns 404, the same as a nonexistent id.
- Tests prove that two owners with identical files never see each other's chunks.

**Network and Secrets**

- The AI service is on the internal network only, with no published port and no proxy route.
- `AI_SERVICE_TOKEN` guards it in case the network boundary fails.
- The LLM provider key lives only in the AI service's env and never reaches the web bundle.
- The AI service's database role cannot read users, sessions, tokens, or documents.

**Untrusted File Content**

- Client files are untrusted input and can contain instructions aimed at the model.
- Excerpts are passed as data, and the model has no tools, links, or write access.
- The answer is rendered as escaped plain text, never as HTML or Markdown links.
- Citations are rebuilt by the API from its own rows, not taken from model text.

**Data Sent to the Provider**

- File text goes to the provider for embeddings at ingestion, and as excerpts when an owner asks.
- Retention follows the provider's API terms; this is stated on the "Ask AI" panel.
- No owner email, name, storage key, or signed URL is sent to the provider.

**Logging**

- Questions, answers, and chunk text are not logged.
- Signed URLs passed to the AI service are not logged.
- Logs keep request id, timings, token counts, and error codes only.

**Abuse**

- Questions are capped at 10 per minute per owner on top of the plan quota.
- Questions are capped at 500 characters and answers at a fixed output budget.
- The client portal has no route to any of this.

## Performance

- **Ingestion** - off the request path on its own queue; uploads never wait for it.
- **Embeddings** - batched per document, one provider call per batch.
- **Search** - one filtered query over a single request's chunks; no global scan.
- **Context** - at most 8 excerpts, so prompt size is bounded.
- **First token** - one embedding call, one query, then the model's first token.
- **Streaming** - the API holds one connection per question; Octane workers are sized for it.
- **Not found** - skips the chat model entirely.

## Error Handling

| Status | Code                       | Cause                                                  |
| ------ | -------------------------- | ------------------------------------------------------ |
| `401`  | `unauthenticated`          | Missing or expired session.                            |
| `403`  | `csrf_failed`              | Missing or mismatched CSRF token.                      |
| `404`  | `not_found`                | Request missing, or owned by another owner.            |
| `409`  | `qa_not_ready`             | No document on the request is `ready` yet.             |
| `409`  | `question_quota_exhausted` | Plan question quota used up (subscription.md).         |
| `422`  | `validation_failed`        | Question empty or over 500 characters.                 |
| `429`  | `rate_limited`             | Over 10 questions per minute; includes Retry-After.    |
| `503`  | `ai_unavailable`           | AI service or provider down before the stream started. |
| `500`  | `internal_error`           | Unexpected failure, with a correlation id.             |

**Response Shape**

- `{ "error": { "code", "message", "details" } }` before the stream starts.
- The same object inside one `error` event after it starts.

**Mid-Stream Failure**

- The partial answer stays on screen, marked as incomplete.
- A failed question does not consume quota.

**Ingestion Failure**

- A failed or unsupported file shows its badge; other files stay searchable.
- An ingestion failure never fails the upload, which has already succeeded.

## Testing

**Unit Tests (AI service, Vitest)**

- Chunker keeps page numbers, never crosses a page, and renumbers from 1.
- Extractor returns pages for a text PDF and `unsupported` for a scanned one.
- Search always adds both scope filters; a call without them is a type error.
- Hits below the similarity floor produce the "not found" answer with no chat call.
- Citation numbers that match no excerpt are dropped.
- Providers are faked; no test calls a real API.

**Feature Tests (API, Pest)**

- A confirmed upload creates a `pending` ingestion and dispatches the job after commit.
- A failed upload dispatches nothing.
- The job marks `ready`, `unsupported`, or `failed` from the AI service result.
- Asking returns 404 for another owner's request, identical to a nonexistent id.
- Asking with no ready document returns 409 `qa_not_ready`.
- Asking with an empty or 501-character question returns 422.
- The 11th question in a minute returns 429.
- An AI service outage returns 503 `ai_unavailable` in the envelope.
- Citations map to item label and file name, and carry no storage key or URL.
- Deleting a document or request removes its chunks and ingestion row.
- Two owners with identical files never retrieve each other's chunks.

**End-to-End Tests (Playwright)**

- Client uploads a PDF; owner sees it become ready and asks a question with a known answer.
- The answer streams in and its citation opens the right file.
- A question with no answer in the files shows the "not found" text.
- The client portal shows no trace of the feature.

**Quality Set**

- A small fixed set of files and questions with known answers checks retrieval and grounding.
- It runs on demand against the real provider, not in CI.

## Development

Each phase ships as its own small PR that references issue #188. A phase is ticked here in the same PR that finishes it.

**Project Structure**

The AI service is its own top-level surface, next to `api/` and `web/`, with its own dependencies, Dockerfile, and CI job. It follows the layout in development.md.

```text
sendocs/
├── ai/                       AI service (Node.js + TypeScript, Fastify)
│   ├── src/
│   │   ├── server.ts         Fastify app, service-token check, routes
│   │   ├── config.ts         Env parsing and validation at startup
│   │   ├── routes/           health.ts, ingest.ts, answer.ts
│   │   ├── ingestion/        Extractor, Chunker
│   │   ├── retrieval/        ChunkStore (pgvector), scoped search
│   │   ├── answering/        Answerer, prompt, citation check
│   │   ├── providers/        EmbeddingProvider, ChatProvider, OpenAI implementation
│   │   └── db.ts             PostgreSQL pool on the restricted role
│   ├── tests/
│   │   ├── unit/             Chunker, Extractor, Answerer, citation check
│   │   ├── integration/      Routes against a real pgvector database
│   │   └── fixtures/         Sample PDF, DOCX, XLSX, scanned image
│   ├── Dockerfile            Development and production images
│   ├── CLAUDE.md             Rules for this service
│   ├── package.json
│   ├── tsconfig.json
│   ├── eslint.config.js
│   └── vitest.config.ts
├── api/
│   ├── app/Assistant/        Controllers, Services, Jobs, AiServiceClient, CitationMapper
│   ├── database/migrations/  vector extension, document_chunks, document_ingestions
│   └── tests/                Feature/Assistant, Unit/Assistant
├── web/
│   └── src/features/assistant/   "Ask AI" panel, stream client, citation list
├── compose.yaml              Adds the internal ai service; pgsql image with pgvector
└── .env.example              AI_SERVICE_URL, AI_SERVICE_TOKEN, provider keys for ai only
```

**Ownership**

- `ai/` owns extraction, chunking, embeddings, retrieval, and the provider calls.
- `api/` owns the schema, authorization, quotas, the ingestion job, and the public endpoint.
- `web/` owns only the panel; it talks to `/api`, never to the AI service.
- Laravel migrations own every table, including the ones the AI service writes.

**Implementation**

- [ ] **A. Service skeleton** - `ai/` with Fastify, strict TypeScript, ESLint, and Vitest; `GET /health`; Dockerfile and internal `ai` service in `compose.yaml`; `AI_SERVICE_URL` and `AI_SERVICE_TOKEN` in `.env.example`; CI runs its checks; `ai/CLAUDE.md` and the root repo map updated.
- [x] **B. Design doc and decision** - this document and TD-011 in decisions.md.
- [ ] **C. Ingestion** - `pgvector` image and extension, `document_chunks` and `document_ingestions` migrations, `IngestDocumentJob` on the `ai` queue, `/v1/ingest` with extraction, chunking, and embeddings, and `qaStatus` on the request detail.
- [ ] **D. Question API** - `POST /api/v1/requests/{id}/questions`, `/v1/answer` with scoped retrieval, citations, and the "not found" answer, stream relay, and `openapi.yaml` updated.
- [ ] **E. Web UI** - the "Ask AI" panel on `/requests/{id}`, streamed answer, citation list, and per-item ingestion badges.
- [ ] **F. Limits and quality** - question quotas in subscription.md, the rate limit, and the quality set of known questions.

**Order**

- A, then C, then D, then E; F can start once D is merged.
- C ships before any UI, so files are ingested before the panel appears.
- Every phase keeps the API, web, and ai suites green in CI.

**Rules for Each Phase**

- An API change updates this document and `openapi.yaml` in the same PR.
- A decision made during a phase moves out of Open Questions into the section that owns it.
- New env keys go in `.env.example` with a comment; secrets never go in the web bundle.
- Isolation tests (two owners, identical files) land with C and D, not later.

## Open Questions

**OCR**

- Scanned PDFs and photos are `unsupported` in the first version.
- Open: add OCR now or later?
- Option: Ship text-only first.
- Option: Add OCR in the first version.

**Models and Cost**

- The embedding and chat models are not chosen yet.
- Open: which models, at what cost per question and per ingested page?
- Option: Small, cheap models first, measured on the quality set.
- Option: Larger models only for paid plans.

**Chunk Retention**

- Chunks live as long as their document.
- Open: delete chunks when a request expires, even if files are kept?
- Option: Keep chunks with the document.
- Option: Delete chunks at expiry and re-ingest on demand.

**Plan Access**

- Question quotas belong in subscription.md.
- Open: is the AI assistant on Free, or paid plans only?
- Option: A small quota on Free.
- Option: Pro and Max only.

**Conversation History**

- No questions or answers are stored.
- Open: keep a per-request history so owners can see past answers?
- Option: Stay stateless.
- Option: Store history with a retention limit.
