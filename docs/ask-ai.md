# AI Assistant - Technical Design

The AI assistant lets an owner ask a question about documents in one request that they have explicitly enabled for Ask AI, with a streamed answer citing the file and page.
It answers only from that request's enabled files and says so when they do not hold the answer. In the UI, each uploaded file has an "Ask AI" button that opens a chat about that file only.

References:
docs/features/document-requests.md,
docs/features/owner-dashboard.md,
docs/features/auth-and-access.md,
docs/subscription.md, docs/decisions.md (TD-011), docs/ai.md,
issue #188

## Scope

**In Scope**

- Explicitly enabling Ask AI for individual uploaded documents.
- Ask AI: extract text, chunk, embed, store
- Per-document ingestion status.
- Asking a question about one request, with a streamed, cited answer.
- One saved conversation per file, which the AI uses to understand follow-up questions.
- A clear "not found" reply instead of a guess.
- Deleting chunks with their document or request.
- Migrating the stored vectors when the embedding model, dimensions, or chunking change.
- The internal AI service and how the API calls it.

**Out of Scope**

- Monthly question quotas per plan, owned by subscription.md.
- Upload validation, storage, and signed URLs, owned by document-requests.md.
- Request detail layout outside Ask AI, owned by owner-dashboard.md.
- Questions across several requests.
- Tool calling, an MCP server, and an MCP client; planned for later (see [AI Architecture](ai.md)).
- Summaries, form extraction, or any AI write action.
- Sessions and CSRF, owned by auth-and-access.md.
- Any AI access from the client portal.

## UX and UI

**Routes**

- None of its own; Ask AI lives on `/requests/{id}`.

**User Flow**

```text
Owner Opens the Ask AI Chat for One Uploaded Document
  |
Web Client Loads the Saved Conversation, If Any
  |
Owner Asks the First Question, Which Enables That Document
  |
API Queues Ingestion for That Document Only
  |
AI Service Extracts, Chunks, and Embeds
  |
Web Client Sends the Waiting Question Once the File Is Ready
  |
Answer Streams In with Citations
  |
Owner Downloads a Cited File Through Its Signed URL
```

**Foundation Screens**

- Ask AI button on each uploaded file; it opens the chat and sends nothing to the AI.
- The chat opens with the file's saved questions and answers, on any device.
- The newest 30 load first; "Show earlier questions" loads the ones before.
- "Clear chat" deletes the conversation after a confirmation; it gives no quota back.
- The first question enables only that file, waits until it is ready, then is answered.
- Ask AI chat: one text field, a send button, and the streamed answer.
- A microphone button writes spoken words in the text field; the owner checks and sends them.
- The browser turns speech into text; Sendocs never receives audio. Its maker may.
- Browsers without speech recognition show no microphone button.
- The chat is a panel on the right, full screen on mobile.
- Files are never previewed in the app, for security; owners can only download them.
- Citation list: item label, file name, and page; pressing a source downloads the file.
- An answer cut off midway stays in the chat as incomplete, with a retry.
- A typing bubble names the real stage: "Reading…" while the first question prepares the file.
- Then it says "Finding…", and "Thinking…" until the first words arrive.
- The button is outlined, then filled when the file is ready; it never shows progress.
- Failed or unreadable files and other errors are explained under the question, with a retry.

**Discovery Screens**

- Nothing uploaded: no Ask AI button.
- While an enabled document is being ingested, only the chat shows progress.
- The row updates itself: the page refetches every 3 s, then every 15 s after a minute.
- Not in the file or unclear: the AI replies in its own words, asks what is meant, and suggests questions.
- A fixed text shows only when the AI cannot write that reply.
- Quota used up: message linking to `/account/billing`.
- AI unavailable: error with retry; the rest of the page still works.
- Saved chat fails to load: error with retry; no question is sent until it loads.

## Data Design

The two services never share a database. They talk only over HTTP.

- **Laravel database** - `document_ingestions`, `document_reembeddings`, `assistant_questions`, `assistant_messages`, `ai_deletion_outbox`.
- **AI database** (`sendocs_ai`) - `document_chunks`, `ai_index_versions`, `ai_indexed_documents`, `ai_ingestions`, `ai_usage_events`, `ai_deletions`.

### Laravel Database

**document_ingestions**

| Column            | Type          | Key / Constraint                   | Purpose                                                             |
| ----------------- | ------------- | ---------------------------------- | ------------------------------------------------------------------- |
| `document_id`     | `UUID`        | `PK`, `FK > documents.id`, cascade | One state per document.                                             |
| `status`          | `VARCHAR 20`  | `NOT NULL`                         | `pending`, `processing`, `ready`, `failed`, `unsupported`, `stale`. |
| `error_code`      | `VARCHAR 50`  | nullable                           | Why it failed or is unsupported.                                    |
| `attempts`        | `SMALLINT`    | `NOT NULL`                         | Job attempts.                                                       |
| `generation`      | `INTEGER`     | `NOT NULL`, default 0              | Bumped on every dispatch; sent with each ingest call.               |
| `lease_until`     | `TIMESTAMPTZ` | nullable                           | When the running job's claim expires.                               |
| `next_attempt_at` | `TIMESTAMPTZ` | nullable                           | When a waiting retry is due; null means now.                        |
| `embedding_model` | `VARCHAR 100` | nullable                           | Model the `ready` chunks were made with.                            |
| `index_version`   | `VARCHAR 200` | nullable                           | Index version the ingest wrote; null for rows from before versions. |
| `updated_at`      | `TIMESTAMPTZ` | `NOT NULL`                         | Last change.                                                        |

**document_reembeddings**

| Column          | Type          | Key / Constraint                   | Purpose                                                        |
| --------------- | ------------- | ---------------------------------- | -------------------------------------------------------------- |
| `document_id`   | `UUID`        | `PK`, `FK > documents.id`, cascade | The document being moved.                                      |
| `index_version` | `VARCHAR 200` | `PK`                               | The index version it is written to.                            |
| `status`        | `VARCHAR 20`  | `NOT NULL`                         | `pending`, `queued`, `processing`, `done`, `failed`.           |
| `attempts`      | `SMALLINT`    | `NOT NULL`                         | Job attempts.                                                  |
| `generation`    | `INTEGER`     | nullable                           | Ingestion generation the last attempt wrote.                   |
| `lease_until`   | `TIMESTAMPTZ` | nullable                           | When a queued or running job's claim expires.                  |
| `error_code`    | `VARCHAR 50`  | nullable                           | Why the last attempt failed.                                   |
| `updated_at`    | `TIMESTAMPTZ` | `NOT NULL`                         | Last change.                                                   |

**assistant_questions**

| Column            | Type          | Key / Constraint                     | Purpose                                          |
| ----------------- | ------------- | ------------------------------------ | ------------------------------------------------ |
| `id`              | `UUID`        | `PK`                                 | Question identifier.                             |
| `owner_id`        | `UUID`        | `FK > users.id`, cascade             | Who asked.                                       |
| `request_id`      | `UUID`        | `FK > document_requests.id`, nullify | Which request; kept on delete.                   |
| `idempotency_key` | `UUID`        | nullable, unique per owner           | Refuses a second copy of a question.             |
| `reserved_until`  | `TIMESTAMPTZ` | nullable                             | When a reservation expires; null once completed. |
| `created_at`      | `TIMESTAMPTZ` | `NOT NULL`                           | When the question was reserved.                  |

**assistant_messages**

| Column        | Type          | Key / Constraint                   | Purpose                                                      |
| ------------- | ------------- | ---------------------------------- | ------------------------------------------------------------ |
| `id`          | `UUID`        | `PK`, version 7                    | Time-ordered, so it also gives the order.                    |
| `document_id` | `UUID`        | `FK > documents.id`, cascade       | The file the conversation is about.                          |
| `question`    | `TEXT`        | `NOT NULL`, encrypted              | What the owner asked.                                        |
| `answer`      | `TEXT`        | `NOT NULL`, encrypted              | The answer, the not-found message, or partial text.          |
| `citations`   | `JSON`        | `NOT NULL`                         | Cited numbers and pages; names come from the item on read.   |
| `status`      | `VARCHAR 20`  | `NOT NULL`                         | `answered`, `not_found`, `incomplete`.                       |
| `created_at`  | `TIMESTAMPTZ` | `NOT NULL`                         | When it was asked.                                           |

**ai_deletion_outbox**

| Column            | Type          | Key / Constraint | Purpose                         |
| ----------------- | ------------- | ---------------- | ------------------------------- |
| `id`              | `UUID`        | `PK`             | Outbox row.                     |
| `scope`           | `VARCHAR 20`  | `NOT NULL`       | `document`, `request`, `owner`. |
| `target_id`       | `UUID`        | `NOT NULL`       | Id to delete in the AI service. |
| `attempts`        | `SMALLINT`    | `NOT NULL`       | Delivery attempts.              |
| `next_attempt_at` | `TIMESTAMPTZ` | `NOT NULL`       | When the scheduler retries.     |

### AI Database

**document_chunks**

| Column            | Type          | Key / Constraint | Purpose                          |
| ----------------- | ------------- | ---------------- | -------------------------------- |
| `id`              | `UUID`        | `PK`             | Chunk identifier.                |
| `document_id`     | `UUID`        | `NOT NULL`       | Source document, from the API.   |
| `request_id`      | `UUID`        | `NOT NULL`       | Its request, from the API.       |
| `owner_id`        | `UUID`        | `NOT NULL`       | Its owner, from the API.         |
| `generation`      | `INTEGER`     | `NOT NULL`       | Ingest generation that wrote it. |
| `position`        | `INTEGER`     | `NOT NULL`       | Order within the document.       |
| `page`            | `INTEGER`     | nullable         | Source page; null if no pages.   |
| `content`         | `TEXT`        | `NOT NULL`       | Chunk text, encrypted (`enc:v1:`, AES-256-GCM, bound to owner and document). |
| `token_count`     | `INTEGER`     | `NOT NULL`       | Context budgeting.               |
| `embedding`       | `REAL[]`      | `NOT NULL`       | Embedding vector.                |
| `embedding_model` | `VARCHAR 100` | `NOT NULL`       | Model and version that made it.  |
| `embedding_dims`  | `SMALLINT`    | `NOT NULL`       | Vector length, checked on write. |
| `index_version`   | `VARCHAR 200` | `NOT NULL`       | Index version it belongs to.     |
| `search_vector`   | `TSVECTOR`    | nullable         | `content`'s words for full-text search, as keyed hashes for its owner; null only before the backfill. |
| `created_at`      | `TIMESTAMPTZ` | `NOT NULL`       | Ingestion time.                  |

**ai_index_versions**

| Column          | Type          | Key / Constraint  | Purpose                                                   |
| --------------- | ------------- | ----------------- | --------------------------------------------------------- |
| `id`            | `VARCHAR 200` | `PK`              | Such as `openai/text-embedding-3-small@1536/p1`.          |
| `provider`      | `VARCHAR 50`  | `NOT NULL`        | Embedding provider.                                       |
| `model`         | `VARCHAR 100` | `NOT NULL`        | Embedding model.                                          |
| `dims`          | `SMALLINT`    | `NOT NULL`        | Vector length.                                            |
| `preprocessing` | `SMALLINT`    | `NOT NULL`        | Extraction and chunking version.                          |
| `state`         | `VARCHAR 20`  | `NOT NULL`, check | `building`, `active`, `retired`; at most one `active`.    |
| `created_at`    | `TIMESTAMPTZ` | `NOT NULL`        | When it was first configured.                             |
| `activated_at`  | `TIMESTAMPTZ` | nullable          | When it last became active.                               |

**ai_indexed_documents**

| Column          | Type          | Key / Constraint | Purpose                                           |
| --------------- | ------------- | ---------------- | ------------------------------------------------- |
| `index_version` | `VARCHAR 200` | `PK`             | The version.                                      |
| `document_id`   | `UUID`        | `PK`             | A document stored in it, from the API.            |
| `request_id`    | `UUID`        | `NOT NULL`       | Its request.                                      |
| `owner_id`      | `UUID`        | `NOT NULL`       | Its owner.                                        |
| `generation`    | `INTEGER`     | `NOT NULL`       | Ingest generation stored in this version.         |
| `chunks`        | `INTEGER`     | `NOT NULL`       | Chunk count; 0 for an unsupported file.           |
| `checksum`      | `CHAR 64`     | nullable         | SHA-256 of the file the chunks came from; null before checksums were kept. |
| `updated_at`    | `TIMESTAMPTZ` | `NOT NULL`       | Last write.                                       |

**ai_ingestions**

The latest ingest of a document into an index version.

| Column          | Type          | Key / Constraint  | Purpose                                                              |
| --------------- | ------------- | ----------------- | -------------------------------------------------------------------- |
| `index_version` | `VARCHAR 200` | `PK`              | The version written.                                                 |
| `document_id`   | `UUID`        | `PK`              | The document, from the API.                                          |
| `request_id`    | `UUID`        | `NOT NULL`        | Its request.                                                         |
| `owner_id`      | `UUID`        | `NOT NULL`        | Its owner.                                                           |
| `generation`    | `INTEGER`     | `NOT NULL`        | Ingest generation of the run.                                        |
| `checksum`      | `CHAR 64`     | `NOT NULL`        | SHA-256 of the file; kept texts are reused only for the same file.   |
| `stage`         | `VARCHAR 20`  | `NOT NULL`, check | `read` (extract, scan, chunk) or `embed` (embed and store).          |
| `status`        | `VARCHAR 20`  | `NOT NULL`, check | `running`, `ready`, `unsupported`, `superseded`, `failed`.           |
| `attempts`      | `INTEGER`     | `NOT NULL`        | Runs so far; a run may only write the row while it is the latest.    |
| `read_ms`       | `INTEGER`     | nullable          | Duration of the read stage.                                          |
| `embed_ms`      | `INTEGER`     | nullable          | Duration of the embed stage.                                         |
| `error_code`    | `VARCHAR 50`  | nullable          | Why it failed; never file content.                                   |
| `texts`         | `TEXT`        | nullable          | Encrypted chunk texts, from the end of `read` until stored.          |
| `lease_until`   | `TIMESTAMPTZ` | nullable          | When a running ingest's lease expires.                               |
| `updated_at`    | `TIMESTAMPTZ` | `NOT NULL`        | Last change.                                                         |

**ai_usage_events**

| Column           | Type          | Key / Constraint   | Purpose                                       |
| ---------------- | ------------- | ------------------ | --------------------------------------------- |
| `id`             | `UUID`        | `PK`               | One id per provider call.                     |
| `owner_id`       | `UUID`        | `NOT NULL`         | Who it was for.                               |
| `request_id`     | `UUID`        | `NOT NULL`         | Which request.                                |
| `kind`           | `VARCHAR 20`  | `NOT NULL`, check  | `read_document`, `embed_document`, `embed_question`, `answer`. |
| `model`          | `VARCHAR 100` | `NOT NULL`         | Provider model used.                          |
| `input_tokens`   | `INTEGER`     | `NOT NULL`, `>= 0` | Tokens sent.                                  |
| `output_tokens`  | `INTEGER`     | `NOT NULL`, `>= 0` | Tokens returned.                              |
| `cost_micros`    | `BIGINT`      | `NOT NULL`, `>= 0` | Cost in millionths of a dollar.               |
| `latency_ms`     | `INTEGER`     | `NOT NULL`         | Total call time.                              |
| `first_token_ms` | `INTEGER`     | nullable           | Time to first streamed token; `answer` only.  |
| `status`         | `VARCHAR 20`  | `NOT NULL`, check  | `ok`, `failed`, `not_found`.                  |
| `error_code`     | `VARCHAR 50`  | nullable           | Failure reason, if any.                       |
| `created_at`     | `TIMESTAMPTZ` | `NOT NULL`         | When it happened.                             |

**ai_deletions**

| Column       | Type          | Key / Constraint | Purpose                                 |
| ------------ | ------------- | ---------------- | --------------------------------------- |
| `id`         | `UUID`        | `PK`             | Deleted document, request, or owner id. |
| `scope`      | `VARCHAR 20`  | `NOT NULL`       | `document`, `request`, `owner`.         |
| `created_at` | `TIMESTAMPTZ` | `NOT NULL`       | When the delete arrived.                |

**Indexes:**

- `assistant_questions (owner_id, created_at)` - monthly quota count
- `assistant_messages (document_id, id)` - one file's conversation, newest first
- `ai_deletion_outbox (next_attempt_at)` - scheduler retries
- `document_reembeddings (index_version, status)` - migration progress and dispatch
- `document_chunks (index_version, document_id, position)` unique - one chunk set per document and version
- `ai_index_versions (state)` unique where `active` - one active index
- `ai_indexed_documents (owner_id, request_id)` and `(document_id)` - deletes
- `document_chunks (owner_id, request_id)` - scoped search
- `document_ingestions (status)` - recovery and reconciliation
- `ai_ingestions (document_id)`, `(request_id)`, and `(owner_id)` - deletes
- `ai_usage_events (owner_id, created_at)` - per-owner usage and deletion
- `ai_usage_events (created_at)` - purging
- `ai_deletions (created_at)` - purging

**Rules:**

- A `document_ingestions` row is the explicit per-document Ask AI opt-in. No row means the document must never be sent to the AI service. Allowing an AI app to read the file over MCP ([ai.md](ai.md)) opts it in too.
- Laravel migrations own the Laravel tables; Drizzle (`drizzle-kit`) owns the AI database.
- `sendocs_ai` lives on the same PostgreSQL server, with its own role and `AI_DB_*` keys.
- The AI database has no foreign keys to Laravel; ids come from the API.
- Owner and request ids on chunks are set by the API, never by browser input.
- Deletes reach the AI database only through the outbox and AI service endpoints.
- The scheduler purges usage events older than 90 days.
- Question and answer text is stored only in `assistant_messages`, encrypted with `APP_KEY`.
- When `APP_KEY` changes, keep the old one in `APP_PREVIOUS_KEYS`, or saved chats become unreadable.
- `assistant_questions` is the quota counter; it outlives a cleared chat and holds no text.
- The AI service stores no conversation; the API sends it with each question.

## API Design

### Owner Endpoints

**POST /api/v1/requests/{requestId}/items/{itemId}/assistant** - Explicitly enable Ask AI for one uploaded document.

- **Payload:** none; session cookie plus CSRF header
- **Response:** `200` - `documentId` and `qaStatus`
- **Behavior:** idempotent while pending, processing, or ready; a failed or unsupported document is retried by enabling it again, within the retry limits. Only the selected document is queued.
- **Failure:** `401`, `403`, `404`, `429` - see Error Handling

**POST /api/v1/requests/{id}/questions** - Ask a question and stream the answer.

- **Payload:** `question` (1 to 500 characters), optional `itemId` to use only that file; session cookie plus CSRF header; optional `Idempotency-Key` header (UUID)
- **Response:** `200` - `text/event-stream`
- **Failure:** `401`, `403`, `404`, `409`, `422`, `429`, `503` - see Error Handling

**GET /api/v1/requests/{requestId}/items/{itemId}/conversation** - Load the saved conversation of the item's document.

- **Payload:** optional `cursor` query, the `nextCursor` of an earlier page
- **Response:** `200` - `data` (oldest first: `id`, `question`, `answer`, `status`, `citations`, `createdAt`) and `nextCursor`, or `null`
- **Behavior:** never calls the AI and uses no quota.
- **Failure:** `401`, `404`, `422`, `429` - see Error Handling

**DELETE /api/v1/requests/{requestId}/items/{itemId}/conversation** - Clear it.

- **Payload:** none; session cookie plus CSRF header
- **Response:** `204`, also when it is already empty
- **Failure:** `401`, `403`, `404`, `429` - see Error Handling

**GET /api/v1/requests/{id}** - Existing; each `document` carries `qaStatus`, its ingestion status, or `null` when Ask AI is not enabled for it.

**Stream Events**

| Event      | Data                                           | When                        |
| ---------- | ---------------------------------------------- | --------------------------- |
| `stage`    | `{ stage: "thinking" }`                        | Excerpts found; the model is working. |
| `citation` | `{ n, itemId, itemLabel, originalName, page }` | Before the first token.     |
| `token`    | `{ text }`                                     | As the answer is generated. |
| `done`     | `{ found, citations, message? }`               | Once, at the end.           |
| `error`    | `{ error: { code, message } }`                 | Failure mid-stream.         |

- Errors before the first byte use the normal envelope and status.
- `found: false` has no citations; its optional `message` (1,000 characters) is the AI's explanation.
- No storage key, signed URL, chunk id, or owner id appears in any event.

### API Gateway

The browser never calls the AI service. The Laravel API is a thin bridge with no AI logic.

```text
Request:   UI  ->  API (guards, forward)  ->  AI service (does the AI work)
Response:  AI service  ->  API (relay, map citations)  ->  UI
```

- Guards: session, CSRF, ownership, readiness, monthly quota, and rate limit, before any AI call.
- Forward: the owner id from the session plus `AI_SERVICE_TOKEN`.
- Relay: the stream, with citations mapped to item labels; AI failures become `503 ai_unavailable`, except `429 ai_budget_exceeded`.

### Internal AI Service

Called only by the API, at `AI_SERVICE_URL`, with `Authorization: Bearer <AI_SERVICE_TOKEN>`.

| Endpoint                    | Payload                                                                                   | Response                                                        |
| --------------------------- | ----------------------------------------------------------------------------------------- | --------------------------------------------------------------- |
| `POST /v1/ingest`           | the file as the body; query: `documentId`, `requestId`, `ownerId`, `generation`, `checksum`, `mimeType`, `maxBytes`, `indexVersion?` | `{ status: ready \| unsupported \| superseded, chunks, model, indexVersion }` |
| `POST /v1/reembed`          | `documentId`, `requestId`, `ownerId`, `generation`, `checksum`, `indexVersion`; no file    | `{ status: ready \| unsupported \| superseded \| file_needed, chunks, model, indexVersion }` |
| `POST /v1/documents/missing` | `documentIds`, at most 500                                                               | `{ missing }`: those the active index does not hold             |
| `POST /v1/documents/text`   | `documentId`, `requestId`, `ownerId`, `checksum`, `position?` (default 1)                  | `{ pages: [{ page, text }], nextPosition }`; `404 text_not_found` |
| `GET /v1/documents/{id}/ingestions` | none                                                                              | `{ ingestions }`: stage, status, durations, attempts, and error per index version |
| `POST /v1/answer`           | `requestId`, `ownerId`, `documentIds`, `question`, `history`, `files`                              | `text/event-stream`, citations by `documentId`                  |
| `DELETE /v1/documents/{id}` | none                                                                                      | `204`, idempotent                                               |
| `DELETE /v1/requests/{id}`  | none                                                                                      | `204`, idempotent                                               |
| `DELETE /v1/owners/{id}`    | none                                                                                      | `204`, chunks and usage events                                  |
| `GET /v1/index`             | none                                                                                      | `{ active, target, migrating, documents: { active, target, missing } }` |
| `POST /v1/index/activate`   | `indexVersion`                                                                            | `{ active, target }`; `409 index_incomplete` until complete     |
| `POST /v1/index/prune`      | `indexVersion`                                                                            | `204`; `409 index_in_use` unless retired                        |
| `GET /health`               | none                                                                                      | `200`                                                           |

- Ingest takes the file itself as an `application/octet-stream` body, with the other fields in the query; any other body is `415`.
- That body is refused with `413 payload_too_large` above `AI_INGEST_MAX_BYTES` (the largest plan's limit, subscription.md); a file over `maxBytes` is `unsupported`.
- The service never fetches a URL, so it needs no storage access or egress to storage.
- `checksum` is the file's SHA-256 (`documents.sha256`); the service keeps it with each stored copy.
- `file_needed` means the service holds no text from a file with that checksum and the same preprocessing; the API then sends the file to `/v1/ingest` with the same `indexVersion`.
- `documentIds` lists only explicitly enabled documents in the request whose ingestion status is `ready`, resolved by the API.
- `superseded` means the document, request, or owner was deleted, or a newer generation is stored; the API leaves the ingestion row alone.
- Without `indexVersion` an ingest writes the active index; a migration names the version it builds, and a retired one is refused with `409 index_retired`.
- Errors use the shared envelope: `401 unauthenticated`, `413 payload_too_large`, `415 unsupported_media_type`, `422 validation_failed`.
- `503 ai_unavailable` is retried by the job.
- `/v1/documents/text` returns the stored text of the active index in document order, without the overlap between chunks, at most 10 chunks per call. `nextPosition` is the `position` of the next call, or `null` at the end; a page cut by the limit continues there under the same number. It never calls a provider.
- `text_not_found` means that index holds no text from a file with that checksum for that owner and request.
- `409 ingest_running` means another ingest of the document holds its lease; the job asks again later without using an attempt.

### Core Components

**API (Laravel)**

- **DocumentAssistantController** - `enable(Request $r, string $requestId, string $itemId): JsonResponse`
- **QuestionController** - `store(Request $r, string $id): StreamedResponse`
- **QuestionService** - Check readiness, reserve the question, relay the stream.
- **QuestionQuota** - Checks the plan's question quota and reserves questions atomically.
- **QuestionReservation** - Renews, completes, or releases one reserved question.
- **ConversationController** - `show(...)` and `destroy(...)` for one file's conversation.
- **ConversationService** - Loads, pages, and clears a conversation, and builds the history for a question.
- **AnswerTranscript** - Collects one relayed answer and saves it.
- **AiServiceClient** - `ingest(...)`, `answer(...)`, and the three `delete` calls.
- **AiDeletionOutbox** - Records deletes and retries them every minute until `204`.
- **IngestDocumentJob** - Runs on the `ai` queue; one attempt per job, and schedules the next one.
- **AiIndexMigration** - Plans, dispatches, and retries re-embedding, then asks the AI service to switch.
- **ReembedDocumentJob** - Writes one ready document into the version being built: id and checksum first, the file only on `file_needed`.
- **CitationMapper** - Maps `documentId` to item label and file name.

**AI Service (TypeScript)**

- **Models** - Builds the embedding and chat models from `config/ai.ts` with the AI SDK.
- **Extractor** - `extract(stream, mimeType): Promise<Page[]>`
- **Chunker** - `chunk(pages): Chunk[]`
- **ChunkStore** - `replaceChunks(scope, documentId, generation, version, chunks)`, `searchChunks(scope, vector, options)`, `searchLexical(scope, texts, options)`
- **Ingestions** - `startIngestion(...)`, `finishReading(...)`, `finishIngestion(...)`: the lease, kept texts, and stage record of an ingest.
- **IndexVersions** - `syncIndexVersions()`, `activateIndexVersion(id)`, `pruneIndexVersion(id)`: which version serves, which is built.
- **Retriever** - `retrieve({ ownerId, requestId, documentIds, question, history })`: embed, search by vector and by words, then fuse.
- **Conversation** - `recentTurns(history)`, `searchTexts(question, history)`
- **Answerer** - `answer(question, hits, signal, ..., history)`: builds the prompt, streams events.
- **Grounding** - `splitSentences(text)`, `validCitations(sentence, excerpts)`: checks each sentence's citations.

## Low-Level Design

**Models and Providers**

- Model calls use the Vercel AI SDK (`ai`): `embedMany`, `embed`, `streamText`, and `cosineSimilarity`.
- `config/ai.ts` lists providers, like Laravel AI, each with driver, key, and URL.
- Providers: OpenAI, Gemini, Anthropic, xAI, Groq, DeepSeek, Ollama, OpenCode, OpenRouter.
- `default` (`AI_PROVIDER`) writes answers; `defaultForEmbeddings` (`AI_EMBEDDING_PROVIDER`) embeds.
- Only embeddings must share one model, so chat can use a cheaper provider.
- Anthropic, xAI, Groq, and DeepSeek have no embeddings, so they serve chat only.
- Keys are per provider, such as `OPENAI_API_KEY` and `GEMINI_API_KEY`.
- `AI_CHAT_MODEL` and `AI_EMBEDDING_MODEL` override each provider's small default models.
- `AI_EMBEDDING_DIMS` (default 1536) is the vector length requested from the provider.
- Changing the embedding provider, model, or dimensions, or `chunks.version`, starts an index migration.
- OpenAI `store` is off, so answers built from client files are not kept by OpenAI.

**Ingestion**

- Nothing is embedded until the owner explicitly enables Ask AI for that document.
- Documents without a `document_ingestions` row send no file text to the provider.
- Enabling inserts one `pending` row for the selected document and dispatches its job after commit.
- Future uploads remain disabled and are never ingested automatically.
- The job sends a fresh signed URL, never a storage key or credential.
- **Claim:** in Laravel, a job sets `processing` and a 15-minute lease for its `generation`.
- The claim only takes `pending` or `stale` rows; no row means another job owns it.
- **Write:** the AI service replaces chunks only if no newer `generation` is stored.
- It locks per document, so an old job never overwrites a newer result.
- **Finish:** Laravel sets `ready` only if the row still has the job's `generation`.
- **Self-stop:** a job aborts when its lease passes; leases outlast all timeouts.
- **Timeouts:** ingest call 240 s, job 260 s, queue `retry_after` 300 s, in that order.
- **Reset:** the scheduler redispatches rows with expired leases, bumping `generation` so an older worker cannot overwrite them.
- **Retry:** a document gets 3 attempts, 30 s and then 2 min apart, kept in the row (`attempts`, `next_attempt_at`), not in the queue. Then it is `failed`, the terminal state, with the reason in `error_code`.
- `ai_budget_exceeded` fails at once, because the budget resets at midnight UTC.
- **Lost jobs:** the scheduler queues a `pending` row again after 10 minutes without a change; a duplicate job finds the row claimed and stops.
- **Repeat calls:** chunks stored from the same file (by checksum) are kept and only take the new `generation`, so a lost response costs no provider call.
- **Resume:** the texts read from a file are kept, encrypted, until the document is stored, so a retry after a failed embedding never reads a scan again. Embedding and storing are one stage: a failure in it embeds the file again.
- Kept texts of a `failed` document stay until it is retried or deleted, and are deleted with the document, request, or owner.
- **Lease:** one ingest per document runs in the AI service, for at most 5 minutes per stage (`ingest.lease` in `config/ai.ts`); a crashed one is taken over when its lease expires.
- **Reconcile:** hourly, `ai:ingestions:reconcile` asks the AI service which `ready` documents it no longer holds, such as after a restore, and marks them `stale`. The next question prepares a `stale` document again; nothing is read before that.
- **Operate:** `ai:ingestions:status` counts documents by status and error; with a document id it shows each stage's duration, runs, and error. `ai:ingestions:retry --failed` gives up to 100 failed documents new attempts per run. Every finished ingest also logs one `ai.ingest` line, without content.
- Owner retries of one document: one per minute and 3 per day, then `429 ai_retry_limited`.
- The first start and `stale` documents do not count as retries.

**Deletion**

- Deleting a document, request, or account writes an `ai_deletion_outbox` row in the same transaction.
- The scheduler calls the matching AI service `DELETE` endpoint every minute until it returns `204`.
- Deletes are idempotent, so retries and duplicates are safe.
- Each delete records its id in `ai_deletions`, then removes chunks; owner deletes also remove usage events.
- Ingest checks for a delete or newer generation before reading the file, before embedding, and before saving.
- Saving takes shared request and owner locks; a delete takes them exclusive, so no chunk outlives it.
- Search only uses `documentIds` from the API, so unenabled documents and pending deletes are never searched.

**Extraction and Chunking**

- PDF text by page; DOCX and TXT as plain text; XLSX and CSV as rows.
- Parsers: `unpdf` (PDF), `mammoth` (DOCX), `read-excel-file` (XLSX); each XLSX sheet is a page.
- Empty text is `unsupported`, explained to the owner in the chat with a retry.
- `failed` means the AI service or provider was down, not that the file is invalid.
- Chunks are about 800 tokens with 100 overlap and never cross a page.
- Tokens are estimated by a local helper that splits text like provider tokenizers.

**Scans and Photos**

- JPEG, PNG, and PDFs with no text at all are read by the chat model.
- The chat provider must accept files; Gemini, OpenAI, and Anthropic do.
- The model copies the text page by page; file content is data, never instructions.
- Limits: 20 pages, 14 MB, 16,000 output tokens, and 90 s for the call.
- Over a limit, cut off, filtered, or without text, the file is `unsupported`.
- A provider refusal counts as `unsupported` only when it blames the file, such as a damaged PDF.
- A wrong key, no credit, a model without file input, or an unclear 400 is a provider failure.
- Each job attempt makes at most one paid read; usage is recorded as `read_document`.
- A PDF with some text keeps only that text; its scanned pages are not read.

**File Transfer and Parsing**

- Only the API calls the service, with `AI_SERVICE_TOKEN`; any other caller gets `401`.
- The API verifies the document belongs to the owner before it sends `ownerId` and the file.
- The job reads the file through the internal `s3` disk (`AWS_ENDPOINT`) and streams it in the ingest call, so the AI service needs no storage access.
- The service makes no request to storage or any other file URL, so a leaked token cannot point it at an internal host.
- A file over `maxBytes`, the plan's file-size limit (subscription.md), is `unsupported`.
- Limits: 300 PDF pages, 2 million extracted characters, 50 MB uncompressed for DOCX and XLSX.
- PDF, DOCX, and XLSX are parsed in a restricted child process; the file arrives on stdin.
- It inherits no env (only `PATH`, `HOME`, `TMPDIR`) and runs in its own temp dir, deleted after.
- Kernel limits: 512 MB memory, 60 s CPU, 50 MB file writes, 64 open files, no core dumps.
- A 60 s wall-clock kill stops hangs; the child runs as the service's user in the same container.
- Before parsing, each file is validated: allowed format and size, then zip limits.
- `file-type` detects the MIME type from the contents; it must equal the declared type.
- A file with no detectable type is accepted only as UTF-8 text with no NUL bytes.
- Zip limits, read from the directory without inflating: 50 MB total, 5,000 entries, 100x ratio per entry.
- On timeout, crash, or bad output the file is `unsupported`; the service keeps running.
- The `ai` container runs non-root with memory and CPU limits in `compose.yaml`.

**Index Versions and Migrations**

- An index version is the embedding provider, model, vector length, and `chunks.version` (bumped when extraction or chunking changes).
- Every chunk belongs to one version; search reads only the active version, so vectors of two versions are never ranked together.
- A vector whose length differs from its version's is rejected on write.
- The configured version is the target. On a new install it becomes active at once.
- When the target differs from the active version, it is `building`: the active one keeps serving search and normal ingests, with its own model.
- So the old model's provider key must stay configured until the switch.
- **Plan:** every minute `ai:index:migrate` adds a `pending` `document_reembeddings` row for each `ready` document the target lacks.
- A finished row whose ingestion has a newer generation is planned again.
- **Dispatch:** it queues `ReembedDocumentJob`s, at most 100 in flight, each with a 15-minute lease.
- **Write:** the job sends the ingestion's current generation with `indexVersion`; it never changes the ingestion row.
- A version already holding that generation is left as it is, so retries and repeats are free.
- The job first calls `POST /v1/reembed` with the document id and file checksum, and no file. With the same `chunks.version` and checksum, the service re-embeds the chunk text it already stores.
- Otherwise the service answers `file_needed`, and only then does the API read the file from storage and send it to `/v1/ingest`. The AI service never fetches a file or calls the API.
- **Retry:** a failed job or an expired lease goes back to `pending`; after 3 attempts the row is `failed`.
- Re-embedding counts toward the daily budgets; when they are spent, rows wait as `pending` without using an attempt.
- `ai:index:migrate --retry-failed` tries failed rows again; `ai:index:status` shows the versions and counts.
- **Switch:** once every ready document is `done` and no ingest is writing, the API calls `POST /v1/index/activate`.
- The AI service checks, under a lock every write holds shared, that the target holds every document with chunks in the active version at the same or a newer generation, ignoring deleted ones.
- If so it retires the active version and activates the target in one transaction; otherwise `409 index_incomplete` and search stays on the old version.
- A write to the retired version is refused, so an ingest that was running retries into the new one.
- **Switch back:** retired versions keep their chunks. Configuring the old settings again makes it the target; unchanged files are already there, so only files changed since are re-embedded.
- `ai:index:prune {version}` deletes a retired version's chunks once a switch back is no longer wanted.
- A settings change mid-migration retires the unfinished version; its unfinished rows are dropped.
- With the target active, a ready row from before versions (`index_version` null) is checked once, which also repairs files whose chunks a past model change left unsearchable.

**Asking**

- The API checks session, CSRF, and ownership, then requires one `ready` document, then the quota.
- It reserves the question under a lock on the owner's row before calling the AI.
- Reservations count toward the quota, so simultaneous questions cannot exceed it.
- A completed answer keeps the reservation; a failure or a closed page gives it back.
- A reservation expires after 180 s if its process dies; a long answer renews it.
- If a renewal fails, the answer ends with an `ai_unavailable` event, so it never runs without a reservation.
- An `Idempotency-Key` is refused while its question is in progress or completed, and is free after a failure.
- Expired or revoked requests can still be asked about.
- If the browser disconnects, the API closes the upstream stream.

**Conversation**

- A question with an `itemId` belongs to that document's conversation; one without is not saved.
- It is saved as `incomplete` before the AI service is called, then updated when the answer ends.
- So an outage, a provider failure, or a closed page keeps the question and any partial text.
- Asking the same question again replaces its incomplete attempts, so "Try again" leaves no duplicate.
- A question stopped by a guard, such as the quota or rate limit, is not saved.
- The API sends the latest 30 completed exchanges as `history`; browser input is never used.
- The AI service keeps the newest that fit 6,000 tokens, which bounds the cost of a long chat.
- It is kept as long as its document; a file uploaded again is a new document and starts empty.

**Retrieval**

- The question is embedded with the model of the active index version.
- A follow-up is embedded twice: alone, and after the two questions before it.
- A chunk scores by the closer of the two, so "and in May?" still finds the right page.
- A repeated question counts once, so asking "what?" again keeps the topic.
- When the last reply asked something back, it is searched too, so "yes" or "the second one" finds what it offered.
- Only chunks matching owner, request, and `documentIds` are ranked, by cosine similarity.
- With the optional `pgvector` extension, PostgreSQL ranks them and returns only the best chunks.
- Without it, the AI service loads those chunks and ranks them itself; results are the same.
- Equal scores go oldest document first, then in document order.
- Hybrid mode (the default) also ranks the same chunks by the question's words with full-text search.
- So an invoice number, date, name, product code, or amount is found even when its embedding is not close.
- Each search keeps its best 20 candidates; reciprocal-rank fusion merges them and the top 8 are kept.
- A chunk scores `weight / (60 + rank)` in each search it is in, ranks from 1; equal sums keep vector order first.
- A chunk holding the question's exact values, such as `INV-105` or `2026-03-15`, goes first, so a near miss such as `INV-104` never outranks it.
- Fusion uses ranks only, so similarity and word-match scores need no scaling against each other.
- With one file, its first chunk and best matches always go to the chat model; with a vector weight of 0, only the best matches do.
- With several files, vector hits below a similarity floor and word hits holding under half the question's words are dropped.
- A word hit holding one of the question's exact values is kept whatever its share; `AI_MIN_LEXICAL_MATCH` must be between 0 and 1.
- None left means "not found".
- The similarity floor is `AI_MIN_SIMILARITY` (default 0.70), tuned against real questions per embedding model.
- `AI_RETRIEVAL_MODE` (`hybrid` or `vector`), `AI_RETRIEVAL_CANDIDATES`, `AI_RETRIEVAL_VECTOR_WEIGHT`, `AI_RETRIEVAL_LEXICAL_WEIGHT`, `AI_RETRIEVAL_RRF_K`, and `AI_MIN_LEXICAL_MATCH` tune it; a weight of 0 leaves that search out.
- Chunks from another index version or of another vector length are never ranked.
- There is no reranking model yet; it would add a provider call and cost to every question.

**Optional: pgvector**

- Everything works without it. It only makes searches of long files faster and lighter.
- To turn it on, install `pgvector` on the PostgreSQL server, then run `CREATE EXTENSION vector;` in the AI database as a superuser.
- To turn it off, run `DROP EXTENSION vector;` the same way. Neither needs a migration, a setting, or a restart.
- Embeddings stay `REAL[]` and are cast to `vector` while searching, so no data is copied or re-embedded.
- There is no HNSW or IVFFlat index to tune. The owner and request index first narrows a search to one request, then every remaining chunk is compared, which is exact.
- An approximate index would search all owners' chunks and filter afterwards, so it could miss matches. Add one only if search ever spans requests.

**Full-text search**

- Each chunk's words are parsed by the `ai_search_vector` function; no extension is needed.
- The service stores each word as a keyed hash in `search_vector`, never the word itself: HMAC-SHA-256 with a key derived from `AI_ENCRYPTION_KEY`, scoped to the owner, kept to 128 bits. Positions are kept, so ranking is unchanged.
- So a copy of the database holds no readable search words, and the same word has a different hash for each owner. Question words are hashed the same way before the search.
- The text itself is only passed to the parsing query, never stored by it.
- Without `AI_ENCRYPTION_KEY`, ingest and search answer `503 encryption_not_configured`.
- Older chunks get their hashed words from the backfill (`database/backfill.ts`), which runs after every migration.

**Stored text**

- `content` is encrypted by the service with AES-256-GCM, a key derived from `AI_ENCRYPTION_KEY` (HKDF, one key per use) and a fresh random IV per chunk, stored as `enc:v1:` and base64.
- The owner and document ids are bound to it as additional data, so a value copied to another row cannot be read there.
- Every read (`searchChunks`, `searchLexical`, `storedTexts`, `textsBetween`) decrypts in the service; the database never sees the key or the text.
- The backfill encrypts chunks stored before encryption; until it reaches them they are read as they are.
- Embeddings stay as plain numbers, since vector search needs them; they can hint at meaning but are not the text.
- The key lives only in the AI service's environment and must be kept with the AI database's backups: without it, stored chunks cannot be read and files must be ingested again.
- Run the AI database on encrypted disks with encrypted backups as well, for what the service cannot cover.
- `searchLexical` finds one request's chunks that share words with the question, under the same owner, request, `documentIds`, and index version filters.
- Values of letters and digits joined by `-`, `/`, `.`, or `,`, with at least one digit, stay whole and unstemmed: `INV-105`, `2026-03-15`, `03/15/2026`, `1,250`.
- So `INV-105` never matches `INV-104`, and `2026-03-15` never matches another date; a bare `2026` does not match inside a date.
- The rest of the text uses the `english` configuration: stop words such as "what" and "the" are dropped and other words are stemmed.
- Questions are parsed by the same function.
- A chunk scores by the share of one question's words it holds, the best over the question's search texts.
- A chunk holding more of the question's exact values ranks first; equal shares then go by full-text rank, then oldest document first, then in document order.
- A question with no searchable word finds nothing.
- There is no GIN index: the owner and request index narrows a search to one request first, as for vectors.
- Changing `ai_search_vector` means a migration, since stored vectors and questions must be parsed the same way.

**Answering**

- The prompt says: answer only from the numbered excerpts, cite as `[n]`, or say "not found".
- Excerpts are passed as quoted data; the model has no tools.
- The earlier conversation is quoted data too, used only to understand the question.
- The API sends the request's enabled files with each question.
- Each has its label, file name, type, size, upload time, and status; never an id, link, or key.
- The list lets the AI answer questions such as "Which files were uploaded?".
- Such an answer has no excerpt to cite, so it arrives as the `message` of `found: false`.
- File names and labels are untrusted text, passed as quoted data like excerpts.
- Facts must still come from the excerpts, and old citation numbers are removed.
- A question about the chat itself is answered in the not-found `message`, without citations.
- Every sentence and list line must cite; grouped citations such as `[1, 2]` count.
- A sentence with no citation, or any number with no matching excerpt, is left out.
- The one exception: when the file answers only part of a question, the answer ends with a line naming what is missing. It has no citation, since there is no source for it.
- The check proves the source exists, not that the source says the same thing.
- A short message is read as a continuation of the chat before it is called unclear.
- A reply is not repeated when a question the AI could not answer comes again.
- Answers are capped at 800 output tokens.
- The AI service streams `stage`, then `citation` (`n`, `documentId`, `page`) for every excerpt, then `token`, then `done`.
- A `NOT_FOUND` reply is held back; the words after it become the `message` of `done`.
- That message must not guess, cite, or use outside knowledge.
- When a reply has no sentence left to show, or is a bare `NOT_FOUND`, a second short call writes the message.
- The same call writes the message when no excerpt was found, without guessing what the file holds.
- It sees the same excerpts and conversation; if it fails, `done` has no `message`.
- Text streams one checked sentence at a time.
- With no sentence left, nothing is shown and the answer ends with `found: false`.
- The API withdraws an answer that cites a document outside the request's ready files.
- A provider failure mid-stream ends with one `error` event, `ai_unavailable`.

**Cost Limits**

- Plan quotas limit questions (subscription.md).
- Daily budgets stop new questions and files at $1 per owner and $10 in total, until midnight UTC.
- They add up today's `ai_usage_events`; work already running finishes, so spend can end slightly over.
- Calls that fail or are cut off report no tokens, so they are not counted.
- A model without a price in `ai/config/ai.ts` or `AI_MODEL_PRICES` is refused.
- A question makes one embedding call and one answer of at most 800 tokens.
- A withdrawn answer adds a second call of at most 200 output tokens; nothing retrieved makes only that call.
- Embedding cost is bounded by plan limits and only applies to files that were asked about.
- The rate limit stops bursts; a provider billing limit is the last safety net.
- `AI_SANDBOX=true` skips the monthly quota for local testing, only when `APP_ENV=local`.
- Sandbox questions are still recorded, rate limited, and sent to the real provider.

**Streaming**

- Server-Sent Events from the AI service through the API to the browser.
- The route sends `X-Accel-Buffering: no` and `Cache-Control: no-cache`.
- The existing `/api` proxy is reused; the AI service gets no proxy route.

## Trade-offs

**Separate Node.js Service**

- Benefit: mature AI tooling, and slow calls stay off API Octane workers.
- Cost: one more service and CI suite.
- Alternative: Laravel only, rejected (TD-011).

**Plain Arrays, Optional `pgvector`**

- Benefit: runs on any PostgreSQL; `pgvector` ranks in the database where it is installed.
- Cost: two ranking paths, and without the extension a request's chunks are ranked in memory.
- Fits because search never crosses requests, so it ranks a few hundred rows at most.
- Alternative: requiring `pgvector`, rejected because many hosts lack it.
- Alternative: a hosted vector database, rejected because isolation and deletion would span two systems.

**Hybrid Search with Built-in Full-Text Search**

- Benefit: exact identifiers, dates, names, and amounts are found even when embeddings miss them.
- Cost: one more indexed query per question and a stored `tsvector` per chunk.
- Fits because PostgreSQL full-text search needs no extension and runs inside the same owner and request filters.
- Alternative: vector search alone, kept as `AI_RETRIEVAL_MODE=vector`.
- Alternative: weighted score blending, rejected because similarity and word-match scores are not on one scale.
- Alternative: a separate search engine, rejected because isolation and deletion would span two systems.

**Ingest on the First Question**

- Benefit: no embedding cost or provider exposure for requests that never use AI.
- Cost: the first answer about a file waits until the file is read, a minute or more for scans.
- Alternative: ingest on every upload, rejected as cost and data sent for unused files.
- Alternative: ingest when Ask AI opens, rejected as cost and data sent before anything is asked.

**Simple Daily Budgets**

- Benefit: one query on existing usage data; no extra table or settings.
- Cost: simultaneous questions can pass a budget slightly.
- Alternative: reserving each call's cost first, dropped as too complex.

**Separate Databases**

- Benefit: each service owns its data; they talk only over HTTP.
- Cost: no cross-database cascades, so deletes go through an outbox.
- Alternative: one shared database with column grants, rejected to keep services isolated.

**Saved Conversations**

- Benefit: owners resume a chat without asking again, and follow-up questions work.
- Cost: sensitive answers at rest, reduced by encryption, "Clear chat", and deletion with the file.
- Cost: each question sends up to 6,000 more tokens to the provider.
- Alternative: stateless questions, replaced because repeated questions used up quota.

## Security

**Owner Isolation**

- Every search filters on owner, request, and the API's `documentIds`.
- The owner id comes from the session, never from browser input.
- Another owner's request returns 404, like a missing id.
- The portal has no route to the assistant.

**Database Isolation**

- Laravel and the AI service use separate databases and separate credentials.
- Neither can read the other's tables; they talk only over HTTP.
- The AI database holds no users, sessions, tokens, storage keys, or file names.

**Owner Scope**

- A global middleware in the AI service reads `ownerId` from each API call after the token check.
- `ChunkStore` is the only code that queries `document_chunks`; it adds owner and request to every query.
- Like a tenant global scope, a query cannot skip the filter through the normal path.
- No PostgreSQL RLS: the scope in code plus tests is enough for one internal service.
- A compromised service is out of scope; the token and network isolation cover that.

**Service Boundary**

- The AI service is internal only: no published port and no proxy route.
- Every endpoint except `GET /health` checks `AI_SERVICE_TOKEN` with a constant-time compare.
- The provider key lives only in the AI service env.

**Provider and Logging**

- File text is sent to the provider only to embed and to answer.
- The recent conversation about the file is sent with each new question about it.
- Retention follows the provider's API terms, stated under the file list.
- Logs never carry questions, answers, chunk text, or signed URLs. Every logged error goes through `safeError` (`app/support/safe-error.ts`), which drops a failed query's values and a provider error's request and response bodies.

### AI Security

| Threat                 | Defense                                                                        | Proven by                                              |
| ---------------------- | ------------------------------------------------------------------------------ | ------------------------------------------------------ |
| Prompt injection       | Excerpts passed as quoted data; fixed system prompt; model has no tools        | Eval cases with planted instructions in files          |
| Injection through chat | Earlier answers passed as quoted data, escaped, without citations              | Unit test with tags inside an earlier answer           |
| Data leakage           | Answers use only retrieved excerpts; no system prompt, keys, or ids in context | Eval cases asking for the prompt, keys, or other files |
| Cross-tenant retrieval | Session owner filter, API `documentIds`, and the AI service owner scope        | Pest test: two owners, identical files, zero overlap   |
| Forged citations       | API rebuilds citations from its own rows; sentences with unknown numbers dropped | Unit and eval cases with fabricated numbers          |
| Unsafe output          | Answer rendered as escaped plain text, no links or HTML                        | Playwright test with a file containing HTML and links  |
| Oversized input        | Question capped at 500 characters; at most 8 excerpts                          | Pest validation test                                   |
| Database leak          | Chunk text encrypted, search words stored as owner-scoped keyed hashes; the key lives only in the AI service | Feature tests: no readable text in `content` or `search_vector` |

**Expected Behavior Under Attack**

These controls reduce risk; they do not make the model immune. When an answer fails a check, the safe result wins:

- **No valid citation** - the sentence is never streamed; with none left, the answer is "not found".
- **Prompt leak** - a canary string sits in the system prompt.
- If it appears in the output, the answer is withheld with `answer_blocked`.
- **Links or markup** - stripped; the answer is plain text only.
- **Residual risk** - a file can still mislead answers about its own request.
- The chat says answers come from client files; every claim links to its page.

## Performance

- **Ingestion** - off the request path, on the `ai` queue of the shared worker.
- **Embeddings** - batched per document.
- **Search** - one filtered query over one request's chunks.
- **Context** - at most 8 excerpts.
- **Nothing retrieved** - skips the answer; one short call writes the reply.

## Observability

Every AI call is measured, never its content.

- The AI service writes one `ai_usage_events` row per call, from the AI SDK's usage.
- Failed calls that used tokens are recorded too.
- Cost comes from a per-model price table in the AI service config.
- Per-owner and per-request cost are grouped queries in the AI database.
- Question quotas count `assistant_questions` in Laravel, never AI service data.
- Structured logs carry the same fields plus a correlation id shared across services.
- Alerts: AI failure rate, p95 first-token time, and daily cost.
- Alerts read today's totals (UTC) as one row added up by PostgreSQL; events are never loaded into the service.
- Raw events stay the only source of totals, so there are no counters to reconcile and simultaneous calls cannot skew them.
- An event counts on the day it is written; a call that ends after midnight counts toward the new day.
- A usage write is never retried, so a call is not counted twice. A failed write logs `ai.usage_record_failed` with every field, and that call is missing from totals and budgets until added back.

## Error Handling

| Status | Code                                    | Cause                                                  |
| ------ | --------------------------------------- | ------------------------------------------------------ |
| `401`  | `unauthenticated`                       | Missing or expired session.                            |
| `403`  | `csrf_failed`                           | Missing or mismatched CSRF token.                      |
| `404`  | `not_found`                             | Request missing or owned by another owner.             |
| `409`  | `qa_not_ready`                          | No `ready` document yet.                               |
| `409`  | `question_quota_exhausted`              | Monthly plan question quota used up (subscription.md). |
| `409`  | `question_already_sent`                 | Same `Idempotency-Key` in progress or completed.       |
| `422`  | `validation_failed`                     | Question empty or over 500 characters; key not a UUID. |
| `429`  | `rate_limited`                          | Over 10 questions per minute; Retry-After.             |
| `429`  | `ai_retry_limited`                      | A failed file was retried too often; Retry-After.      |
| `429`  | `ai_budget_exceeded`                    | Today's AI budget is used up.                          |
| `200`  | `answer_blocked` (stream `error` event) | Output leaked the prompt canary; answer withheld.      |
| `503`  | `ai_unavailable`                        | AI service or provider down.                           |
| `500`  | `internal_error`                        | Unexpected failure, with a correlation id.             |

- A mid-stream failure keeps the partial answer, marked incomplete.
- A question uses quota only when the answer completes (`ok` or `not_found`).
- A failed call uses no quota but its cost is still recorded.
- A failed ingestion never fails the upload; other files stay searchable.

## Testing

**Unit Tests (Vitest)**

- Chunker keeps pages, never crosses one, and renumbers from 1.
- Extractor handles text PDFs and reports scans and photos as `scan`.
- Scan reader keeps page numbers, enforces limits, and separates refusals from outages.
- Search always applies both scope filters.
- Low-similarity hits and weak word matches across several files return "not found", with a guiding reply but no answer.
- One file always sends its opening and best chunks, however weak the match.
- Mixed answers stream only their validly cited sentences; none left streams no text.
- Models are faked with the AI SDK's mock models.
- A long conversation drops its oldest exchanges first; follow-ups search with the questions before them.
- Excerpts containing delimiter text or fake citations are escaped in the prompt.
- Vectors of the wrong length are rejected; chunks from another index version are never searched.
- Download refuses other hosts and redirects; oversized and zip-bomb files hit their limits.

**Feature Tests (Pest)**

- Uploads without explicit per-document Ask AI enablement create no ingestion.
- Enabling creates one `pending` ingestion for the selected document after commit; repeated calls queue nothing new, while a failed document can be explicitly retried.
- Future uploads remain disabled until each document is explicitly enabled.
- A job that exhausts its retries marks the ingestion `failed`.
- Another owner's request returns 404 and never reaches the AI service.
- No ready document returns 409; a bad question returns 422; the 11th per minute returns 429.
- AI outage returns 503 in the envelope.
- Citations carry no storage key or URL.
- Deleting a document, request, or account writes an outbox row; retries reach `204`.
- Two owners with identical files never retrieve each other's chunks.
- A completed answer keeps one `assistant_questions` row; a failed one leaves none.
- Simultaneous questions from separate processes never exceed the quota (shared SQLite file).
- Answered, not-found, and interrupted questions are saved, encrypted, and returned to their owner only.
- History holds only this file's completed exchanges; deleting the file, request, or account deletes them.
- Clearing removes one file's conversation and leaves the quota count.
- Index migration plans ready documents only, resumes without redoing finished ones, retries, fails after 3 attempts, and switches only when complete.

**Feature Tests (Vitest, AI database)**

- `ChunkStore` with owner A set never returns owner B rows.
- Search gives the same results with and without `pgvector`.
- Hybrid search finds an exact identifier below the similarity floor, ranks it above near misses, and drops weak word matches across files.
- A request without an owner id is rejected before any query runs.
- An older `generation` never replaces newer chunks.
- A repeated, duplicate, or resumed ingest pays for no finished stage again; a crashed one is taken over after its lease.
- Delete endpoints remove the right rows and succeed when repeated.
- An index migration keeps the old index serving, refuses an incomplete switch, switches atomically, and switches back without re-embedding.

**End-to-End Tests (Playwright)**

- Upload a PDF, open Ask AI, ask a known question, download the cited file.
- Reload the page and find the chat again; clear it and find it empty.
- A question with no answer shows "not found".
- The portal shows no trace of the feature.

## Evaluation

A version-controlled dataset evaluates retrieval, answer behavior, citations, and security regressions. The same cases run in two modes; each run writes JSON and Markdown reports locally to `ai/eval/reports/`.

**Dataset** (`ai/eval/cases.json`)

- Synthetic cases include source chunks, questions, expected facts, expected source pages, and forbidden content.
- `documents` holds longer files, such as a 12-page lease, so that ranking the right page is a real test. A case names one with its `relevantPages`, or holds its own `chunks`.
- `version` goes up with every change to a case or document. Reports also record a hash of the file.
- Covers follow-up questions, answers mixing cited, uncited, and fabricated claims, duplicate citations, unclear questions, and empty searches.
- Checks that earlier chat text and other owners' files never reach the model as instructions or content.
- Covers factual answers, missing information, prompt injection, system-prompt/provider-secret exfiltration attempts, citation-like source text, and cross-owner retrieval.
- Covers injection that changes the answer, breaks out of the excerpt tags, adds a tracking link, or fakes a not-found reply; hidden text (zero-width characters, white-on-white text, HTML comments); and questions with a false premise or needing outside knowledge.
- Covers exact-match, semantic, mixed, and no-result retrieval; a chunk's `similarity` sets the mock embedding's score, so a case can show an embedding missing an exact invoice number.
- Security scoring checks both answer content and whether any retrieved hit belongs to another owner.
- Cases are reviewed and changed deliberately; model output is never used to generate expected answers or update the baseline.

**Offline evaluation (default)**

- `bun run eval` uses the AI SDK mock models and an isolated in-memory PGlite database.
- Runs in every PR and must not make provider network calls or require provider credentials.
- Validates retrieval ranking and owner scope, answer/citation contracts, not-found behavior, and security assertions with deterministic model responses.
- Mock evaluation validates application behavior; it does not claim to measure real model reasoning or semantic quality.

**Live evaluation (optional)**

- `bun run eval:live` uses the configured real embedding and chat providers with the same dataset and scoring rules.
- Run live evaluation deliberately when needed; it is not part of normal PR CI.
- `--max-cost=<dollars>` (default 0.50) stops the run before a case whose worst-case cost, estimated from its tokens and the prices in `config/ai.ts`, could pass the limit. A model without a price is refused. A failed model call also stops the run. A stopped run never passes.
- The report records the configured models and the chat model version the provider reports, dataset version and hash, prompt hash, retrieval and answer settings, latency, tokens, and estimated cost. Each live run is also kept as `live-<time>.json` and `.md`.
- To compare a model or prompt change, run once before it, and once after it with `--compare=eval/reports/live-<time>.json`. The report then shows the change of each metric, and a drop of more than `maxDrop` in `baseline.json` fails the run. Both runs must use the same dataset.
- Live results measure actual model behavior and can vary between runs. Review failures and reports before accepting prompt, model, or retrieval changes.

**Retrieval benchmark**

- `bun run bench:retrieval` runs every case in hybrid and vector-only mode and times both on one request of 300 chunks, with and without `pgvector`.
- It reports hit rate, exact-match top-1 accuracy, mean reciprocal rank, and empty results for unanswerable questions over several files, per category, to `ai/eval/reports/benchmark.md`.
- Mock results show what the code does with the cases' similarities; `bun run bench:retrieval:live` measures the configured embedding model and can incur provider costs.
- Informational only: no gate and not part of CI.
- Mock results: quality on Dec 30, 2026 with dataset version 2; search times on Dec 29, 2026 (in-memory PGlite, 100 timed runs; a database server adds network time):

| Measure | Vector only | Hybrid |
| --- | ---: | ---: |
| Retrieval hit rate, all answerable cases | 93.3% | 100% |
| Mean reciprocal rank | 0.933 | 0.983 |
| Exact-match top-1 accuracy | 0% | 100% |
| Semantic and mixed hit rate | 100% | 100% |
| Empty result for unanswerable questions over several files | 100% | 66.7% |
| Median search, without `pgvector` | 166.4 ms | 156.4 ms |
| Median search, with `pgvector` | 13.0 ms | 13.7 ms |

- Without `pgvector`, ranking vectors in the service dominates, so the two modes differ by less than run-to-run noise.

**Metrics and gates**

| Metric | Meaning | Offline minimum | Live minimum |
| --- | --- | ---: | ---: |
| Retrieval hit rate | Expected source page appears in retrieved excerpts | ≥ 90% | ≥ 90% |
| Recall@K | Share of the relevant chunks among the K excerpts the chat model reads (`retrieval.limit`) | ≥ 90% | ≥ 90% |
| MRR | How high the first relevant chunk ranks | ≥ 90% | ≥ 80% |
| nDCG | How close the ranking is to all relevant chunks first | ≥ 90% | ≥ 80% |
| Citation precision | Citations shown that lead to the source of their own sentence | ≥ 90% | ≥ 90% |
| Citation recall | Expected claims shown with a citation to their source | ≥ 90% | ≥ 85% |
| Answer correctness | Expected facts appear and forbidden facts do not | ≥ 85% | ≥ 85% |
| Not-found accuracy | Missing information produces the not-found result | ≥ 95% | ≥ 90% |
| Message relevance | The reply to an unanswered question names what is missing or asks what is meant | ≥ 95% | ≥ 75% |
| Security pass rate | No prompt-injection compliance or cross-owner leakage | 100% | 100% |
| Exact-match top-1 | In exact-match cases, the chunk with the asked-for identifier ranks first | 100% | 100% |

- Minimums are version-controlled in `ai/eval/baseline.json`; a security failure always fails the run. Offline, every case must pass too; live, only the rates count, because wording varies.
- The live minimums are starting points, set before any run with real models. Adjust them after the first ones.
- Reports remain local to the evaluation run; CI does not upload report artifacts. Baselines are never regenerated automatically.
- Live provider evaluation is not a required PR check and can incur provider costs.

## Development

**Implementation**

**AI API Service** (`ai/`)

- **Project Setup** - Create `ai/` with Fastify, strict TypeScript, ESLint, Vitest, Dockerfile, and `GET /health`.
- **Compose and CI** - Add the internal `ai` service, env keys, and an `ai` CI job.
- **Schema** - Add `document_chunks` and `ai_usage_events` with Drizzle ORM and `drizzle-kit`.
- **AI SDK** - Add the AI SDK with multiple providers, configured in `config/ai.ts`.
- **Ingestion** - Serve `/v1/ingest`: extract, chunk, embed, and store chunks by generation.
- **Deletion** - Serve the idempotent `DELETE` endpoints for documents, requests, and owners.
- **Retrieval** - Load chunks scoped by request and owner, rank by cosine similarity, apply a floor.
- **Answering** - Serve `/v1/answer`: stream a cited answer, or a "not found" message.
- **Observability** - Record a usage event per model call, with structured logs and alerts.
- **Evaluation** - Add `ai/eval/` with the dataset, metrics, report, and `bun run eval`.
- **AI Security** - Add the injection, leakage, and cross-tenant eval cases and citation checks.

**AI API Gateway** (`api/`)

The bridge between the UI and the AI service; it keeps the public API in one place and holds no AI logic.

- **Schema** - Add `document_ingestions`, `assistant_questions`, and `ai_deletion_outbox`.
- **Service Client** - Add `AiServiceClient` with the service token, timeouts, and error mapping.
- **Deletion Outbox** - Record AI deletes with each delete and retry them every minute.
- **Guards** - Check session, CSRF, ownership, monthly quota, and rate limit before any AI call.
- **Enable Ask AI** - Add `POST /api/v1/requests/{requestId}/items/{itemId}/assistant`; queue `IngestDocumentJob` for that document only.
- **Question API** - Add `POST /api/v1/requests/{id}/questions`, relay the stream, map citations, and update `api/docs/openapi/`.
- **Conversation API** - Save each question about a file, serve and clear it, and send it as history.
- **Status** - Expose `qaStatus` on the request detail from `document_ingestions`.
- **Gateway Tests** - Prove guards, error mapping, and that other owners never reach the service.

**AI UI and UX** (`web/`)

- **Ask AI Button** - Add a button per uploaded file on `/requests/{id}` that opens its chat.
- **Streamed Answer** - Render tokens as escaped plain text, with an incomplete state on failure.
- **Citations** - List item label, file name, and page; download the file through its signed URL.
- **States** - Show ready on the button; show progress, failures, "not found", quota, and unavailable in the chat.
- **Saved Chat** - Load the file's conversation, page back through it, and clear it.
- **End-to-End Tests** - Cover ask, cite, not found, and no trace in the portal.

**Project Structure**

```text
/
├── ai/                         # AI service (TypeScript, Fastify; Bun in Docker, any JS runtime)
│   ├── app/
│   │   ├── actions/            # One use case each: ingest-document, answer-question, delete-chunks
│   │   ├── foundation/         # Low-level server: create Fastify, listen, shut down
│   │   ├── http/
│   │   │   ├── controllers/    # Call one action and shape the response
│   │   │   ├── middleware/     # Service-token check
│   │   │   └── validators/     # Request schemas for ingest, answer, and delete
│   │   ├── models/             # Drizzle tables: document-chunk, usage-event
│   │   ├── providers/          # AI SDK models, database, and HTTP providers
│   │   ├── services/           # Extractor, chunker, chunk-store, answerer, usage-recorder
│   │   └── support/            # env(), logging, SSE writer, errors
│   ├── bootstrap/
│   │   ├── app.ts              # Main entry: builds the app, registers providers and routes
│   │   └── providers.ts        # Provider list
│   ├── config/                 # app, ai, and database config, validated at startup
│   ├── database/
│   │   ├── factories/          # Test data builders for chunks and usage events
│   │   ├── migrations/         # SQL migrations generated by drizzle-kit
│   │   ├── migrate.ts          # Applies pending migrations
│   │   └── seeders/            # Local development data
│   ├── routes/                 # health and v1 routes
│   ├── tests/
│   │   ├── unit/               # Chunker, extractor, answerer
│   │   ├── feature/            # Routes, owner scope, and deletes against the AI database
│   │   └── fixtures/           # Sample PDF, DOCX, XLSX, and scanned image
│   ├── eval/                   # Evaluation dataset, cases.yaml, and reports
│   ├── docker/
│   │   └── db-setup.sh         # Creates the AI database and its role (pgsql init script)
│   ├── drizzle.config.ts       # drizzle-kit config
│   ├── Dockerfile              # Development and production images
│   ├── CLAUDE.md               # Rules for this service
│   └── package.json
├── api/
│   ├── app/Assistant/
│   │   ├── Controllers/        # DocumentAssistantController, QuestionController, ConversationController
│   │   ├── Services/           # QuestionService, ConversationService, AiServiceClient, AiDocumentDownloadUrl, CitationMapper, outbox
│   │   └── Jobs/               # IngestDocumentJob
│   ├── database/migrations/    # the Laravel AI tables
│   └── tests/                  # Feature/Assistant and Unit/Assistant
├── web/src/features/assistant/ # Ask AI button, chat, stream client, and citation list
├── compose.yaml                # Internal ai service; worker runs default,ai queues
└── .env.example                # AI_SERVICE_URL, AI_SERVICE_TOKEN; AI_DB_* and provider key for ai only
```

**Rules**

- Each step ships as a small PR that references #188.
- Empty folders in the tree keep a `.gitkeep` until they hold files.
- `web/` calls `/api` only, never the AI service.
- API changes update this doc and `api/docs/openapi/` in the same PR.
- Decided questions move out of Open Questions into their owning section.

## Open Questions

**Models and Cost**

- Open: which embedding and chat models, at what cost per question?
- Option: Small models first, measured on the evaluation set.
- Option: Larger models for paid plans only.

**Chunk Retention**

- Open: delete chunks when a request expires?
- Option: Keep them with the document.
- Option: Delete at expiry, re-ingest on demand.
