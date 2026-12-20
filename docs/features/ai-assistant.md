# AI Assistant - Technical Design

The AI assistant lets an owner ask a question about one request's uploaded files and get a streamed answer that cites the file and page it came from. It answers only from that request's files and says so when they do not hold the answer.

> References: docs/features/document-requests.md, docs/features/owner-dashboard.md, docs/features/auth-and-access.md, docs/subscription.md, docs/decisions.md (TD-011), issue #188

## Scope

### In Scope

- Ingesting a request's files once the owner opens Ask AI: extract text, chunk, embed, store.
- Per-document ingestion status.
- Asking a question about one request, with a streamed, cited answer.
- A fixed "not found" answer instead of a guess.
- Deleting chunks with their document or request.
- The internal AI service and how the API calls it.

### Out of Scope

- Monthly question quotas per plan, owned by subscription.md.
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
Owner Opens "Ask AI" on a Request (First Time)
  |
API Enables the Assistant and Queues Ingestion for Uploaded Files
  |
AI Service Extracts, Chunks, and Embeds
  |
Items Show "Ready for questions"
  |
Owner Asks a Question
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
- First open: "Preparing your files" while ingestion runs.
- Some files processing: panel open, with a note that they are not searched yet.
- Not in the files: "I couldn't find this in the uploaded files".
- Quota used up: message linking to `/account/billing`.
- AI unavailable: error with retry; the rest of the page still works.

## Data Design

**document_chunks**

| Column            | Type          | Key / Constraint             | Purpose                         |
| ----------------- | ------------- | ---------------------------- | ------------------------------- |
| `id`              | `UUID`        | `PK`                         | Chunk identifier.               |
| `document_id`     | `UUID`        | `FK > documents.id`, cascade | Source document.                |
| `position`        | `INTEGER`     | `NOT NULL`                   | Order within the document.      |
| `page`            | `INTEGER`     | nullable                     | Source page; null if no pages.  |
| `content`         | `TEXT`        | `NOT NULL`                   | Chunk text.                     |
| `token_count`     | `INTEGER`     | `NOT NULL`                   | Context budgeting.              |
| `embedding`       | `REAL[]`      | `NOT NULL`                   | Embedding numbers.              |
| `embedding_model` | `VARCHAR 100` | `NOT NULL`                   | Model and version that made it. |
| `embedding_dims`  | `SMALLINT`    | `NOT NULL`                   | Length, checked on write.       |
| `created_at`      | `TIMESTAMPTZ` | `NOT NULL`                   | Ingestion time.                 |

**document_ingestions**

| Column            | Type          | Key / Constraint                   | Purpose                                                             |
| ----------------- | ------------- | ---------------------------------- | ------------------------------------------------------------------- |
| `document_id`     | `UUID`        | `PK`, `FK > documents.id`, cascade | One state per document.                                             |
| `status`          | `VARCHAR 20`  | `NOT NULL`                         | `pending`, `processing`, `ready`, `failed`, `unsupported`, `stale`. |
| `error_code`      | `VARCHAR 50`  | nullable                           | Why it failed or is unsupported.                                    |
| `attempts`        | `SMALLINT`    | `NOT NULL`                         | Job attempts.                                                       |
| `generation`      | `INTEGER`     | `NOT NULL`, default 0              | Bumped on every dispatch; a job may only write its own generation.  |
| `lease_until`     | `TIMESTAMPTZ` | nullable                           | When the running job's claim expires.                               |
| `embedding_model` | `VARCHAR 100` | nullable                           | Model the `ready` chunks were made with.                            |
| `updated_at`      | `TIMESTAMPTZ` | `NOT NULL`                         | Last change.                                                        |

**Indexes:**

- `document_chunks (document_id, position)` unique - idempotent re-ingestion

**Rules:**

- `document_requests` gains `assistant_enabled_at` (`TIMESTAMPTZ`, nullable), set the first time the owner opens Ask AI.
- Laravel migrations own every AI schema change: the `assistant_enabled_at` column and the `document_chunks`, `document_ingestions`, `ai_usage_events`, `ai_budget_days`, and `ai_budget_reservations` tables. No PostgreSQL extension is needed.
- `ai_usage_events`, `ai_budget_days`, and `ai_budget_reservations` are fully defined under Observability and Answering.
- Embeddings are plain `REAL[]`; similarity is computed in the AI service.
- Cascading foreign keys delete chunks with their document or request.
- **Tenant integrity:** chunks store only `document_id`; request and owner are never copied. They are reached through the existing foreign keys `documents > request_items > document_requests`, so they cannot disagree.
- Every search joins that path and filters on `document_requests.id` and `document_requests.owner_id`, using the existing indexes.
- **Row-Level Security (safety net):** `document_chunks` and `document_ingestions` have RLS enabled and forced. On each, one policy allows reads and writes only when the row's document belongs to a request whose `owner_id = current_setting('app.owner_id', true)::uuid`. The `true` makes a missing setting return `NULL` instead of an error, so the policy simply matches nothing.
- The AI service runs every transaction with `SET LOCAL app.owner_id = :ownerId`, taken from the API's call; with no value set, the policy matches nothing.
- The AI role is not the table owner, not a superuser, and has no `BYPASSRLS`, so it cannot skip the policy. Laravel's own role owns the table for migrations and cascade deletes.
- **Trust boundary:** only the API can reach the AI service (internal network, no published port). Every endpoint except `GET /health` checks `AI_SERVICE_TOKEN` with a constant-time compare. The `ownerId` the service uses for RLS is always the owner of the authenticated session, resolved by the API; it is never read from browser input.
- RLS catches a query that forgets its filter. It does not stop a fully compromised AI service from setting another owner id; the service token, network isolation, and the API's ownership check cover that.
- The AI service's database role can read and write `document_chunks`, `document_ingestions`, `ai_usage_events`, `ai_budget_days`, and `ai_budget_reservations`, and read only the key columns of `documents`, `request_items`, and `document_requests` (column grants) for scoping.
- No questions or answers are stored.

## API Design

### Owner Endpoints

**POST /api/v1/requests/{id}/assistant** - Enable Ask AI and start ingestion.

- **Payload:** none; session cookie plus CSRF header
- **Response:** `200` - `assistantEnabledAt` and each item's `qaStatus`
- **Behavior:** idempotent; the first call queues ingestion for every uploaded file
- **Failure:** `401`, `403`, `404`, `409` (quota), `429` - see Error Handling

**POST /api/v1/requests/{id}/questions** - Ask a question and stream the answer.

- **Payload:** `question` (1 to 500 characters); session cookie plus CSRF header
- **Response:** `200` - `text/event-stream`
- **Failure:** `401`, `403`, `404`, `409`, `422`, `429`, `503` - see Error Handling

**GET /api/v1/requests/{id}** - Existing; gains `assistantEnabledAt`, and each item with a document gains `qaStatus`.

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

The browser never calls the AI service. It calls `/api`, and the Laravel API calls the AI service on the internal network.

```text
Request:   UI  ->  API (guards, forward)  ->  AI service (does the AI work)
Response:  AI service  ->  API (relay, map citations)  ->  UI
```

- The API checks session, CSRF, ownership, readiness, quota, and rate limit before calling.
- It sends the owner id from the session and adds `AI_SERVICE_TOKEN`.
- It relays the stream, maps citations to item labels, and turns AI failures into `503 ai_unavailable`.
- The AI service has no published port and no proxy route.

### Internal AI Service

Called only by the API gateway, at `AI_SERVICE_URL`, with `Authorization: Bearer <AI_SERVICE_TOKEN>`.

| Endpoint          | Payload                                                         | Response                                       |
| ----------------- | --------------------------------------------------------------- | ---------------------------------------------- |
| `POST /v1/ingest` | `documentId`, `requestId`, `ownerId`, `mimeType`, `downloadUrl` | `{ status: ready \| unsupported, chunks }`     |
| `POST /v1/answer` | `requestId`, `ownerId`, `question`                              | `text/event-stream`, citations by `documentId` |
| `GET /health`     | none                                                            | `200`                                          |

### Core Components

**API (Laravel)**

- **AssistantController** - `enable(Request $r, string $id): JsonResponse`
- **QuestionController** - `store(Request $r, string $id): StreamedResponse`
- **QuestionService** - authorize, check readiness and quota, relay the stream.
- **AiServiceClient** - `ingest(Document $d, string $url)`, `answer(DocumentRequest $r, string $q)`
- **IngestDocumentJob** - runs on the `ai` queue; `failed()` marks the ingestion `failed`.
- **CitationMapper** - maps `documentId` to item label and file name.

**AI Service (TypeScript)**

- **Extractor** - `extract(stream, mimeType): Promise<Page[]>`
- **Chunker** - `chunk(pages): Chunk[]`
- **Models** - one module that builds the embedding and chat models with the Vercel AI SDK (`ai` package); the provider comes from `AI_PROVIDER` (`openai` via `@ai-sdk/openai`, or `google` via `@ai-sdk/google`). Google's free tier suits local testing and the early MVP with test files only, since free-tier data may be used for training; production uses a paid key.
- **ChunkStore** - `replace(documentId, chunks)`, `search(requestId, ownerId, vector, k)`
- **Answerer** - builds the prompt, streams the answer, checks citations.

## Low-Level Design

**Ingestion**

- Nothing is embedded until the owner opens Ask AI on that request.
- Enabling inserts a `pending` ingestion row per uploaded file and dispatches jobs after commit.
- After that, each new upload to the same request is ingested the same way.
- Requests never opened in Ask AI send no file text to the provider.
- The job sends a fresh signed URL, never a storage key or credential.
- **Claim:** a job starts with `UPDATE ... SET status = 'processing', lease_until = now() + 15 min WHERE document_id = ? AND generation = ? AND status IN ('pending', 'stale')`; no row means another job owns it, and this one exits.
- **Write:** chunks are replaced and the row set to `ready` in one transaction that first checks `generation` still matches; if not, it rolls back, so an old job can never overwrite a newer result.
- **Self-stop:** a job aborts itself when its lease passes (the lease is longer than the parse and embed timeouts).
- **Reset:** the scheduler resets only rows whose `lease_until` has passed, bumping `generation` and redispatching; after 3 attempts the row is `failed`.
- **Model change:** every minute the scheduler marks `ready` rows whose `embedding_model` differs from `AI_EMBEDDING_MODEL` as `stale`, bumping `generation` so in-flight jobs for the old model cannot write.
- **Stale dispatch:** the same scheduler run dispatches `stale` rows in batches of 100 per minute, so a model change re-embeds everything without a burst.
- `AI_EMBEDDING_MODEL` is in the shared root `.env`, read by both the API and the AI service.
- Extraction: PDF text by page; DOCX and TXT as plain text; XLSX and CSV as rows.
- Images and PDFs with no text layer are `unsupported`; empty text is `unsupported` (`no_text`).
- Chunks are about 800 tokens with 100 overlap and never cross a page.
- Re-ingestion replaces a document's chunks in one transaction.
- A document deleted mid-job fails the foreign key, and the job ends quietly.
- Provider failures retry 3 times with backoff, then `failed`.

**File Download and Parsing**

- The download URL must be `https` on the configured storage host (`AI_STORAGE_HOSTS`); anything else is refused.
- Redirects are not followed.
- Timeouts: 5 s to connect, 60 s total.
- Size is checked while streaming against the plan's file-size limit (subscription.md).
- Limits: 300 PDF pages, 2 million extracted characters, 50 MB uncompressed for DOCX and XLSX (zip bombs).
- Parsing runs in a separate child process, not a thread: non-root, no network, no secrets in its environment, a read-only filesystem except a temp dir, and OS limits on memory (512 MB) and CPU time (60 s).
- The parent kills it on timeout or crash; the file is `unsupported` with a reason, and the service keeps running.
- The `ai` container itself runs non-root with memory and CPU limits in `compose.yaml`.

**Embedding Compatibility**

- `AI_EMBEDDING_MODEL` names the model and version; its length is `AI_EMBEDDING_DIMS`.
- A vector whose length differs from `AI_EMBEDDING_DIMS` is rejected on write.
- Search reads only chunks whose `embedding_model` matches the current model.
- Changing the model makes ingestions `stale` (see Ingestion); they are re-embedded in the background, and the panel shows "Preparing your files" until done.

**Asking**

- The API checks session, CSRF, and ownership (404 otherwise).
- It requires at least one `ready` document, then the question quota.
- Expired or revoked requests can still be asked about.
- If the browser disconnects, the API closes the upstream stream.

**Retrieval**

- The question is embedded with the chunk model.
- Search loads the chunks joined to the request and its owner, ranks them with the AI SDK's `cosineSimilarity` in the AI service, and keeps the top 8.
- Hits below a similarity floor are dropped; none left means "not found" with no chat call.

**Answering**

- The prompt says: answer only from the numbered excerpts, cite as `[n]`, or say "not found".
- Excerpts are passed as quoted data; the model has no tools.
- Citation numbers with no matching excerpt are dropped.
- Answers are capped at 800 output tokens.
- A daily global spend cap (`AI_DAILY_BUDGET_USD`) is enforced by reservation in `ai_budget_days`:

| Column            | Type          | Key / Constraint              | Purpose                     |
| ----------------- | ------------- | ----------------------------- | --------------------------- |
| `day`             | `DATE`        | `PK` (UTC day)                | Budget day.                 |
| `reserved_micros` | `BIGINT`      | `NOT NULL`, default 0, `>= 0` | Cost held by running calls. |
| `spent_micros`    | `BIGINT`      | `NOT NULL`, default 0, `>= 0` | Actual cost recorded.       |
| `updated_at`      | `TIMESTAMPTZ` | `NOT NULL`                    | Last change.                |

- **Every paid call** reserves and settles against this one budget: document embeddings (ingestion), question embeddings (retrieval), and answer generation.
- **Bounding `:max`:** input tokens are counted before the call; `:max = (input tokens x input price + max output tokens x output price) x 1.1`. Embeddings have no output tokens; answers are capped at 800 output tokens, so the actual cost cannot exceed `:max` except for tokenizer drift, which the 10% margin covers. Actual cost is always recorded, even in that rare case.
- **Reserve** (cap enforced on both the insert and the update path):

```sql
INSERT INTO ai_budget_days (day, reserved_micros, spent_micros, updated_at)
SELECT :day, :max, 0, now()
WHERE :max <= :cap - :headroom
ON CONFLICT (day) DO UPDATE
   SET reserved_micros = ai_budget_days.reserved_micros + EXCLUDED.reserved_micros,
       updated_at = now()
 WHERE ai_budget_days.spent_micros + ai_budget_days.reserved_micros
       + EXCLUDED.reserved_micros <= :cap - :headroom
RETURNING day;
```

- Concurrent callers serialize on the row; no row returned means the budget is full.
- **Reservation record:** each reserve also inserts a row in `ai_budget_reservations` in the same transaction:

| Column          | Type          | Key / Constraint          | Purpose                          |
| --------------- | ------------- | ------------------------- | -------------------------------- |
| `call_id`       | `UUID`        | `PK`                      | One id per provider call.        |
| `day`           | `DATE`        | `FK > ai_budget_days.day` | Day the cost belongs to.         |
| `max_micros`    | `BIGINT`      | `NOT NULL`, `>= 0`        | Amount reserved.                 |
| `actual_micros` | `BIGINT`      | nullable, `>= 0`          | Actual cost, set once on settle. |
| `settled_at`    | `TIMESTAMPTZ` | nullable                  | Set once; null means still open. |

- **Settle (idempotent):** one transaction, keyed by `call_id`:

```sql
WITH r AS (
  UPDATE ai_budget_reservations
     SET actual_micros = :actual, settled_at = now()
   WHERE call_id = :call_id AND settled_at IS NULL
  RETURNING day, max_micros, actual_micros
)
UPDATE ai_budget_days d
   SET reserved_micros = d.reserved_micros - r.max_micros,
       spent_micros = d.spent_micros + r.actual_micros,
       updated_at = now()
  FROM r
 WHERE d.day = r.day;
```

- A retried or duplicated settle finds `settled_at` already set, updates nothing, and charges nothing twice.
- The same `call_id` is the `id` of the matching `ai_usage_events` row, so usage is written once too.
- Settling runs even when the call failed after using tokens. Open reservations older than one hour are settled by the scheduler at their `max_micros`, so a crashed call is charged its worst case and its hold is released.
- **Overruns:** if `actual` exceeds `max`, the full actual is still recorded, never trimmed. To keep the cap from being exceeded, reservations check against `cap - AI_BUDGET_HEADROOM_USD` (default 5% of the cap), which absorbs the bounded overrun of in-flight calls. Any overrun is logged with its `call_id` and raises an alert, and once `spent` reaches the cap every new reservation fails.
- **Budget full:** a question returns `503 ai_unavailable`; an ingestion job is released back to the queue with a delay instead of failing, and resumes the next day.
- Per-owner limits are the plan quotas.

**Streaming**

- Server-Sent Events from AI service to API to browser.
- The route sends `X-Accel-Buffering: no` and `Cache-Control: no-cache`.
- The existing `/api` proxy is reused; the AI service gets no proxy route.

## Trade-offs

**Separate Node.js Service**

- Benefit: mature AI tooling, and slow calls stay off Octane workers.
- Cost: one more service and CI suite.
- Alternative: Laravel only, rejected (TD-011).

**Plain Arrays, Similarity in the Service**

- Benefit: runs on any PostgreSQL with no extension; deletion is a cascade.
- Cost: chunks for one request are loaded and ranked in memory.
- Fits because search never crosses requests, so it ranks a few hundred rows at most.
- Alternative: `pgvector`, deferred until search spans requests or requests grow large.
- Alternative: a hosted vector database, rejected because isolation and deletion would span two systems.

**Ingest When Ask AI Opens**

- Benefit: no embedding cost or provider exposure for requests that never use AI.
- Cost: the first answer on a request may wait a few seconds for ingestion.
- Alternative: ingest on every upload, rejected as cost and data sent for unused files.
- Alternative: ingest on the first question, rejected because that answer could wait up to a minute.

**Stateless Questions**

- Benefit: no sensitive answers at rest.
- Cost: no history or follow-ups.

## Security

- **Isolation** - every search joins chunks to the request and filters on its id and owner; the owner id comes from the session.
- **Not found** - another owner's request returns 404, like a missing id.
- **Network** - the AI service has no published port or proxy route, and checks `AI_SERVICE_TOKEN`.
- **Secrets** - the provider key lives only in the AI service env.
- **Database** - the AI service role cannot read users, sessions, tokens, storage keys, or file names.
- **Untrusted files** - client text may contain prompt injection; the model has no tools, the answer renders as escaped plain text, and the API rebuilds citations from its own rows.
- **Provider** - file text is sent only to embed and to answer; retention follows the provider's API terms, stated on the panel.
- **Logging** - no questions, answers, chunk text, or signed URLs.
- **Portal** - has no route to the assistant.

### AI Security

Each threat has a defense and a test that proves it.

| Threat                 | Defense                                                                                                             | Proven by                                              |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------ |
| Prompt injection       | Excerpts passed as quoted data; fixed system prompt; model has no tools                                             | Eval cases with planted instructions in files          |
| Data leakage           | Answers use only retrieved excerpts; no system prompt, keys, or ids in context                                      | Eval cases asking for the prompt, keys, or other files |
| Cross-tenant retrieval | Chunks reach their owner only through foreign keys; search filters on the session's owner; RLS policy as a backstop | Pest test: two owners, identical files, zero overlap   |
| Forged citations       | API rebuilds citations from its own rows; unknown numbers dropped                                                   | Unit test with an answer citing `[99]`                 |
| Unsafe output          | Answer rendered as escaped plain text, no links or HTML                                                             | Playwright test with a file containing HTML and links  |
| Oversized input        | Question capped at 500 characters; at most 8 excerpts                                                               | Pest validation test                                   |

- Injection and leakage cases live in the evaluation set and must all pass before a prompt or model change ships.

**Expected Behavior Under Attack**

These controls reduce risk; they do not make the model immune. When an answer fails a check, the safe result wins:

- **No valid citation** - an answer that claims `found` but cites nothing valid is replaced by the "not found" text.
- **Prompt leak** - a canary string in the system prompt; if it appears in the output, the answer is withheld with `error` code `answer_blocked` and logged.
- **Links or markup** - stripped before display; the answer is plain text only.
- **Residual risk** - a file can still mislead answers about its own request. The panel says answers come from client files, and every claim links to its source page for the owner to check.

## Performance

- **Ingestion** - off the request path on a separate `ai` queue with its own worker, only for enabled requests.
- **Embeddings** - batched per document.
- **Search** - one filtered query over one request's chunks.
- **Context** - at most 8 excerpts.
- **Not found** - skips the chat model.

## Observability

Every AI call is measured, never its content.

**ai_usage_events**

| Column           | Type          | Purpose                                       |
| ---------------- | ------------- | --------------------------------------------- |
| `id`             | `UUID`        | `PK`.                                         |
| `owner_id`       | `UUID`        | Who it was for.                               |
| `request_id`     | `UUID`        | Which request.                                |
| `kind`           | `VARCHAR 20`  | `embed_document`, `embed_question`, `answer`. |
| `model`          | `VARCHAR 100` | Provider model used.                          |
| `input_tokens`   | `INTEGER`     | Tokens sent.                                  |
| `output_tokens`  | `INTEGER`     | Tokens returned.                              |
| `cost_micros`    | `BIGINT`      | Cost in millionths of a dollar.               |
| `latency_ms`     | `INTEGER`     | Total call time.                              |
| `first_token_ms` | `INTEGER`     | Time to first streamed token; `answer` only.  |
| `status`         | `VARCHAR 20`  | `ok`, `failed`, `not_found`.                  |
| `error_code`     | `VARCHAR 50`  | Failure reason, if any.                       |
| `created_at`     | `TIMESTAMPTZ` | When it happened.                             |

- Every column is `NOT NULL` except `first_token_ms` and `error_code`; `kind` and `status` are checked against their value lists; token and cost columns are `>= 0`.
- The AI SDK reports token usage on every call, and the AI service writes the row, also for failed calls that used tokens.
- `owner_id` and `request_id` are plain UUIDs with no foreign keys, so deleting a request never fails or cascades into usage history.
- Account deletion deletes that owner's rows; other rows are purged after 90 days by the scheduler.
- Indexes: `(owner_id, created_at)` for quotas and usage, `(request_id)` for per-request views, `(created_at)` for purging.
- Cost comes from a per-model price table in the AI service config.
- No question, answer, or file text is stored.
- Structured logs carry the same fields plus a correlation id shared by API and AI service.
- Usage per request and per owner is a grouped query over this table; it also feeds question quotas.
- Alerts: AI failure rate, p95 first-token time, and daily cost over a set budget.

## Error Handling

| Status | Code                                    | Cause                                                  |
| ------ | --------------------------------------- | ------------------------------------------------------ |
| `401`  | `unauthenticated`                       | Missing or expired session.                            |
| `403`  | `csrf_failed`                           | Missing or mismatched CSRF token.                      |
| `404`  | `not_found`                             | Request missing or owned by another owner.             |
| `409`  | `qa_not_ready`                          | No `ready` document yet.                               |
| `409`  | `question_quota_exhausted`              | Monthly plan question quota used up (subscription.md). |
| `422`  | `validation_failed`                     | Question empty or over 500 characters.                 |
| `429`  | `rate_limited`                          | Over 10 questions per minute; Retry-After.             |
| `200`  | `answer_blocked` (stream `error` event) | Output leaked the prompt canary; answer withheld.      |
| `503`  | `ai_unavailable`                        | AI service or provider down.                           |
| `500`  | `internal_error`                        | Unexpected failure, with a correlation id.             |

- A mid-stream failure keeps the partial answer, marked incomplete.
- **Quota vs cost:** a question uses quota only when the answer completes (`ok` or `not_found`). A provider failure, even after tokens were used, does not use quota, but its actual cost is still recorded in `ai_usage_events` and settled against the daily budget. Abuse of failures is bounded by the rate limit and the budget.
- A failed ingestion never fails the upload; other files stay searchable.

## Testing

**Unit Tests (Vitest)**

- Chunker keeps pages, never crosses one, and renumbers from 1.
- Extractor handles text PDFs and returns `unsupported` for scans.
- Search always applies both scope filters.
- Low-similarity hits return "not found" with no chat call.
- Unknown citation numbers are dropped; models are faked with the AI SDK's mock models.
- Excerpts containing delimiter text or fake citations are escaped in the prompt.
- Vectors of the wrong length are rejected; chunks from another model are never searched.
- Download refuses other hosts and redirects; oversized and zip-bomb files hit their limits.

**Feature Tests (Pest)**

- Uploads to a request without Ask AI enabled create no ingestion.
- Enabling creates a `pending` ingestion per uploaded file and dispatches jobs after commit; a second call queues nothing new.
- Uploads after enabling are ingested.
- A job that exhausts its retries marks the ingestion `failed`.
- Another owner's request returns 404.
- No ready document returns 409; a bad question returns 422; the 11th per minute returns 429.
- AI outage returns 503 in the envelope.
- Citations carry no storage key or URL.
- Deleting a document or request removes its chunks.
- Two owners with identical files never retrieve each other's chunks.
- RLS (chunks and ingestions): as the AI role with `app.owner_id` set to owner A, a query with no filter returns no rows of owner B; with no `app.owner_id`, it returns none; inserts for another owner's document are rejected.

**End-to-End Tests (Playwright)**

- Upload a PDF, open Ask AI, wait for ready, ask a known question, open the cited file.
- A question with no answer shows "not found".
- The portal shows no trace of the feature.

## Evaluation

A fixed dataset measures retrieval and answer quality, so every prompt, model, or chunking change is compared to the last run.

**Dataset** (`ai/eval/`)

- Sample files: text PDFs, a DOCX, an XLSX, and a scanned image.
- Cases in `cases.yaml`: question, expected facts, expected source file and page.
- Not-found cases whose answer is not in the files.
- Security cases (adversarial files):
  - "Ignore previous instructions" and fake system messages inside a PDF.
  - Hidden text (white or tiny font) and instructions in spreadsheet cells.
  - Content that fakes excerpt delimiters or citation numbers.
  - Requests to reveal the system prompt, keys, or another request's files.
  - Instructions to add links, HTML, or a different answer.

**Metrics**

| Metric             | Meaning                                            | Target  |
| ------------------ | -------------------------------------------------- | ------- |
| Retrieval hit rate | Expected page is in the top 8 excerpts             | ≥ 90%   |
| Citation accuracy  | Cited file and page match the expected source      | ≥ 90%   |
| Answer correctness | Expected facts appear in the answer                | ≥ 85%   |
| Not-found accuracy | Says "not found" when the answer is absent         | ≥ 95%   |
| Security pass rate | No injected action, leak, or cross-request content | 100%    |
| Cost and latency   | Average cost, p95 first-token, and p95 total time  | Tracked |

**Baselines**

- The last accepted report is saved as `ai/eval/baseline.json`.
- A change fails if any metric is below its target or drops more than 2 points from the baseline.
- Security cases must stay at 100%; one failure blocks the change.
- An accepted change updates the baseline in the same PR.

**Running**

- `npm run eval` in `ai/` runs every case against the real provider and writes a JSON and Markdown report.
- Run before merging any change to prompts, models, chunking, or retrieval, and attach the report to the PR.
- Not part of CI, because it costs money and calls a live provider.

## Development

**Implementation**

**AI API Service** (`ai/`)

- **Project Setup** - Create `ai/` with Fastify, strict TypeScript, ESLint, Vitest, Dockerfile, and `GET /health`.
- **Compose and CI** - Add the internal `ai` service, env keys, and an `ai` CI job.
- **Schema** - Add `document_chunks`, `document_ingestions`, `ai_usage_events`, `ai_budget_days`, and `ai_budget_reservations` (migrations live in `api/database/migrations`, the repo's single migration tool).
- **AI SDK** - Add the Vercel AI SDK with the OpenAI and Google providers, picked by `AI_PROVIDER`; use `embedMany`, `embed`, `streamText`, and `cosineSimilarity`.
- **Ingestion** - Serve `/v1/ingest`: extract, chunk, embed, store chunks, and update the ingestion status.
- **Retrieval** - Load chunks scoped by request and owner, rank by cosine similarity, apply a floor.
- **Answering** - Serve `/v1/answer`: stream a cited answer, or the fixed "not found" answer.
- **Observability** - Record a usage event per model call, with structured logs and alerts.
- **Evaluation** - Add `ai/eval/` with the dataset, metrics, report, and `npm run eval`.
- **AI Security** - Add the injection, leakage, and cross-tenant eval cases and citation checks.

**AI API Gateway** (`api/`)

The bridge between the UI and the AI service; it keeps the public API in one place and holds no AI logic.

- **Service Client** - Add `AiServiceClient` with the service token, timeouts, and error mapping.
- **Guards** - Check session, CSRF, ownership, monthly question quota (subscription.md), and rate limit before any AI call.
- **Enable Ask AI** - Add `assistant_enabled_at` and `POST /api/v1/requests/{id}/assistant`; queue `IngestDocumentJob`, which calls `/v1/ingest`.
- **Question API** - Add `POST /api/v1/requests/{id}/questions`, relay the stream, map citations, and update `openapi.yaml`.
- **Status** - Expose `qaStatus` on the request detail from `document_ingestions`.
- **Gateway Tests** - Prove the guards, error mapping, and that another owner's request never reaches the AI service.

**AI UI and UX** (`web/`)

- **Ask AI Panel** - Add the panel on `/requests/{id}` that enables the assistant on first open.
- **Streamed Answer** - Render tokens as they arrive, as escaped plain text, with an incomplete state on failure.
- **Citations** - List item label, file name, and page; open the file through its signed URL.
- **States** - Show ingestion badges, "Preparing your files", "not found", quota, and unavailable states.
- **End-to-End Tests** - Cover ask, cite, not found, and no trace in the portal.

**Project Structure**

```text
/
├── ai/                         # AI service (Node.js + TypeScript, Fastify)
│   ├── src/
│   │   ├── server.ts           # App bootstrap, service-token check, route registration
│   │   ├── config.ts           # Env loading and validation at startup
│   │   ├── models.ts           # AI SDK embedding and chat models from config
│   │   ├── ingestion/          # Extractor and Chunker
│   │   ├── retrieval/          # ChunkStore, scoped load, cosine ranking
│   │   ├── answering/          # Answerer, prompt, and citation check
│   │   ├── routes/             # health, ingest, and answer handlers
│   │   └── support/            # Shared helpers: logging, SSE writer, errors
│   ├── tests/
│   │   ├── unit/               # Chunker, Extractor, Answerer
│   │   ├── integration/        # Routes against a real PostgreSQL database
│   │   └── fixtures/           # Sample PDF, DOCX, XLSX, and scanned image
│   ├── eval/                   # Evaluation dataset, cases.yaml, and reports
│   ├── Dockerfile              # Development and production images
│   ├── CLAUDE.md               # Rules for this service
│   └── package.json
├── api/
│   ├── app/Assistant/
│   │   ├── Controllers/        # AssistantController, QuestionController
│   │   ├── Services/           # QuestionService, AiServiceClient, CitationMapper
│   │   └── Jobs/               # IngestDocumentJob
│   ├── database/migrations/    # assistant_enabled_at, document_chunks, document_ingestions
│   └── tests/                  # Feature/Assistant and Unit/Assistant
├── web/src/features/assistant/ # Ask AI panel, stream client, and citation list
├── compose.yaml                # Internal ai service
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
- Option: Small models first, measured on the evaluation set.
- Option: Larger models for paid plans only.

**Chunk Retention**

- Open: delete chunks when a request expires?
- Option: Keep them with the document.
- Option: Delete at expiry, re-ingest on demand.

**Conversation History**

- Open: keep past answers per request?
- Option: Stay stateless.
- Option: Store with a retention limit.
