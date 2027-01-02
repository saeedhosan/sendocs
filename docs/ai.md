# AI Architecture - Technical Design

Sendocs uses AI to help owners understand and work with their documents. This document describes the current implementation and planned architecture. Planned capabilities are not implemented features.

References:
[Technical Design](design.md),
[Development](development.md),
[TD-011](decisions.md#td-011---ai-service-and-embedding-storage)

## Scope

- Ask AI: ingestion, retrieval, answers, limits, and the AI service.
- Planned orchestration, tools, and MCP integration.
- AI-specific security and testing requirements.

Authentication and authorization are documented in the relevant API documents.

## Ask AI

An owner opens a chat on one uploaded file and asks about it. The answer streams in, cites the file and page, and uses only that request's enabled files. When they do not hold the answer, the AI says so and asks what is meant.

- The Backend authenticates the owner, checks access and readiness, enforces quotas and rate limits, and owns conversations and ingestion state.
- The AI service reads files, creates embeddings, searches, and streams cited answers.
- The browser calls only the Backend. The client portal has no trace of the feature.
- The model has no tools. For questions about the files themselves, the Backend sends the request's file list (label, name, type, size, upload time, status) with the question.

Columns are defined by the migrations in `api/` and `ai/`, and the public endpoints by [the OpenAPI contract](../api/docs/openapi/ask-ai.yml). Monthly questions per plan are in [subscription.md](subscription.md).

### Enabling and Ingestion

- **Opt-in per file:** nothing is sent to the AI service until the owner asks the first question about a file, or allows an AI app to read it over MCP. A `document_ingestions` row is that opt-in; no row means the file must never be sent.
- **Status:** `pending`, `processing`, `ready`, `failed`, `unsupported`, or `stale`, shown as `qaStatus`. `failed` means the service or provider was down; `unsupported` means the file has no readable text or breaks a limit.
- **Transfer:** a job on the `ai` queue sends the file itself in the request body. The AI service never fetches a URL and has no storage access.
- **Generations:** each dispatch raises `generation`, and an older run never overwrites a newer one. Jobs hold a 15-minute lease; timeouts must stay in the order ingest call 240 s, job 260 s, queue `retry_after` 300 s.
- **Retries:** 3 attempts, 30 s and then 2 min apart, then `failed`. An owner can retry a file once a minute and 3 times a day. Texts already read are kept, encrypted, so a retry does not pay for a scan twice. Between attempts `qaRetrying` is true and the chat says AI is busy and trying again; the real error stays on the server.
- **Extraction:** PDF by page, DOCX and TXT as text, XLSX and CSV as rows. Chunks are about 800 tokens with 100 overlap and never cross a page.
- **Scans and photos:** JPEG, PNG, and PDFs with no text at all are read by the chat model, so its provider must accept files. Limits: 20 pages, 14 MB, 16,000 output tokens, 90 s. A PDF with some text keeps only that text.
- **Parsing limits:** 300 PDF pages, 2 million characters, and 50 MB, 5,000 entries, and a 100x ratio for zipped formats. The detected type must match the declared one. PDF, DOCX, and XLSX are parsed in a child process with no secrets, 512 MB memory, and 60 s.

| Command (`php artisan`) | Purpose |
| --- | --- |
| `ai:ingestions:status {document?}` | Counts by status and error, or one file's stages. |
| `ai:ingestions:retry --failed` | Gives up to 100 failed files new attempts. |
| `ai:ingestions:reconcile` | Hourly: marks `ready` files the AI service no longer holds as `stale`; the next question prepares them again. |
| `ai:index:status`, `ai:index:migrate`, `ai:index:prune {version}` | Show, run (every minute), and clean up an index migration. |

### Retrieval

- Every search filters by owner, request, and the `ready` document ids the Backend sends. `ChunkStore` is the only code that queries chunks.
- **Hybrid search:** cosine similarity and PostgreSQL full-text search each give their best 20 chunks, reciprocal-rank fusion (`weight / (60 + rank)`) merges them, and the top 8 go to the model.
- A chunk holding the question's exact value, such as `INV-105` or `2026-03-15`, ranks first, so a near miss never outranks it.
- A follow-up is searched alone and together with the two questions before it, so "and in May?" finds the right page.
- With one file, its first chunk and best matches are always sent. With several, weak matches are dropped (`AI_MIN_SIMILARITY`, default 0.55, and `AI_MIN_LEXICAL_MATCH`); none left means "not found". The default comes from a real run with Gemini embeddings (Jan 2, 2027): the closest right match of a case scored 0.60 to 0.87, so 0.70 dropped some of them.
- `AI_RETRIEVAL_*` settings tune this; `AI_RETRIEVAL_MODE=vector` turns full-text search off.
- **`pgvector` is optional** and only makes long files faster. Turn it on with `CREATE EXTENSION vector;` in the AI database as a superuser and off with `DROP EXTENSION vector;`; neither needs a migration or restart. There is no approximate index: search never crosses requests, so comparing every chunk is exact and small.

**Changing the embedding model.** The provider, model, vector length, and `chunks.version` together form an index version. Changing one builds a new version beside the active one, which keeps serving until every `ready` file has moved, then the switch is atomic. Keep the old provider's key until then. Text already stored is re-embedded without sending the file again. Retired versions stay, so switching back is cheap, until `ai:index:prune` removes them.

### Answers and Conversations

- The model may use only the numbered excerpts and must cite each sentence as `[n]`. A sentence without a valid citation is dropped before it is shown; with none left, the answer is `found: false`. The one exception is a last line naming what the file does not cover.
- This proves that the source exists, not that it says the same thing.
- A `found: false` answer can carry a `message` of up to 1,000 characters: what is missing, what is meant, or an answer about the file list. It must not guess or cite.
- Questions are 1 to 500 characters and answers at most 800 output tokens.
- **Stream:** Server-Sent Events `stage`, `citation`, `token`, then `done` or `error`. Errors before the first byte use the normal envelope.
- **Conversation:** one per file, stored encrypted in `assistant_messages` and deleted with the file or by "Clear chat". The last 30 completed exchanges are sent with a question, cut to the newest 6,000 tokens. A question without an `itemId` is not saved.
- **Quota:** a question is reserved under a lock before the AI call and counts only when the answer completes. Failed or closed answers give it back, and clearing a chat does not. An `Idempotency-Key` stops a question from being sent twice.

### Costs and Models

- Daily budgets stop new questions and files at $1 per owner and $10 in total, until midnight UTC (`429 ai_budget_exceeded`). Simultaneous work can pass them slightly.
- Questions are limited to 10 per minute per owner. A model without a price in `ai/config/ai.ts` or `AI_MODEL_PRICES` is refused.
- `AI_PROVIDER` writes answers and `AI_EMBEDDING_PROVIDER` embeds; `AI_CHAT_MODEL`, `AI_EMBEDDING_MODEL`, and `AI_EMBEDDING_DIMS` override the defaults. Anthropic, xAI, Groq, and DeepSeek serve chat only. Keys live only in the AI service.
- Each provider call writes one `ai_usage_events` row with tokens, cost, latency, and status, never content.
- `AI_SANDBOX=true` skips the monthly quota, only when `APP_ENV=local`.

### Stored Data

- Chunk text is encrypted with AES-256-GCM and bound to its owner and document. Search words are stored only as keyed hashes per owner. Embeddings stay as plain numbers, which can hint at meaning.
- Back up `AI_ENCRYPTION_KEY` with the AI database: without it, chunks cannot be read and files must be ingested again. When `APP_KEY` changes, keep the old one in `APP_PREVIOUS_KEYS`, or saved chats become unreadable.
- Deleting a file, request, or account writes an `ai_deletion_outbox` row in the same transaction; the scheduler calls the AI service every minute until it confirms. Pending deletes are never searched.

### Internal Service API

Called only by the Backend, with `Authorization: Bearer <AI_SERVICE_TOKEN>`. The service has no published port and no proxy route.

| Endpoint | Purpose |
| --- | --- |
| `POST /v1/ingest` | Read, chunk, embed, and store one file, sent as the body. |
| `POST /v1/reembed` | Embed stored text into another index version; `file_needed` if it holds none. |
| `POST /v1/answer` | Stream a cited answer. |
| `POST /v1/documents/text` | Return a file's stored text, 10 chunks a call. |
| `POST /v1/documents/missing` | Which of up to 500 ids the active index lacks. |
| `GET /v1/documents/{id}/ingestions` | Stages, durations, and errors. |
| `DELETE /v1/documents/{id}`, `/v1/requests/{id}`, `/v1/owners/{id}` | Delete stored data; safe to repeat. |
| `GET /v1/index`, `POST /v1/index/activate`, `POST /v1/index/prune` | Manage index versions. |
| `GET /health` | Health check, without the token. |

### Attacks and Defenses

| Threat | Defense |
| --- | --- |
| Prompt injection in a file, name, or earlier answer | Passed as escaped, quoted data; fixed system prompt; no tools. |
| Leaking the prompt or keys | Keys and ids are never given to the model; sentences without a valid citation are dropped. |
| Reading another owner's files | Owner from the session, ids from the Backend, and an owner filter in the AI service. |
| Forged citations | Unknown numbers are dropped, and the Backend rebuilds citations from its own rows. |
| Unsafe output | Shown as escaped plain text, without links or HTML. |

These reduce the risk but do not remove it: a file can still mislead answers about its own request.

### Evaluation

The cases in `ai/eval/datasets/cases/`, one file per topic, measure retrieval, citations, answers, and security. Minimums are in `ai/eval/scorer/baseline.json`, and a security failure always fails the run. Reports go to `ai/eval/reports/`. `ai/eval/README.md` shows where to change what.

- `bun run eval` uses mock models, runs on every PR, and checks the application, not a model's quality.
- `bun run eval:live` uses the configured models, costs money, and stops at `--max-cost` (default $0.50). To judge a model or prompt change, run it before, and after with `--compare=<report.json>`. The live minimums are starting points, set before any real run.
- `bun run eval:free` is a live run on Gemini's free tier. It ignores the configured models, allows only free ones, and waits between cases to fit the limits, so it takes several minutes. Set `GEMINI_API_KEY` to a key from a Google project **without a billing account**: the script cannot see whether billing is on. Google may use free-tier content to improve its products, so never use that key for client files. The scores describe Gemini, not another configured model. A failed call is tried again after a minute, twice; then the run stops and the report names the provider's reason. When that is the daily limit, try again tomorrow.
- `--repeat=3` runs each case 3 times, because a real model answers differently each time. The report adds pass@3 (at least one try passed), pass^3 (every try passed), and the unstable cases. Judge by pass^3: an owner needs a right answer every time. Costs and free-tier requests grow with the number of tries.
- `bun run eval:judge --free` lets a second model check each answer of the newest live run against the rubric in `ai/eval/scorer/rubric.ts`: faithful to the excerpts, honest about what is missing, and relevant. It finds what the code checks cannot, such as a wrong extra sentence that cites the right page. Use `--model=<provider>/<model>` for another judge, never the model that answered. The judge only reports; it never fails a run.
- Labels are optional. The judge writes up to 30 answers to `ai/eval/reports/labels-<run>.csv`. Write `pass` or `fail` under `human` and run it again: it then shows how often the judge agrees with you. Without labels, treat its verdicts as hints.
- A live report also lists, for each case over several files, how close the best relevant and the best other match were. Use it to tune `AI_MIN_SIMILARITY`: the relevant ones should be above the limit, the others below.
- `bun run eval:bench` compares hybrid and vector search. With mock embeddings (Jan 2, 2027), hybrid found 100% of the answerable cases and vector search alone 96.4%.
- **From GitHub:** Actions > AI evaluation > Run workflow runs any of these commands. `eval` and `eval:bench` need no key. The others read their keys from the secrets of the `ai-evaluation` environment (Settings > Environments), named as in `.env.example`, such as `GEMINI_API_KEY`. Keep them out of the repository secrets, which every workflow can read, and make yourself a required reviewer, so that no job gets a key until you approve it. Save only a no-billing Gemini key there: `eval:free` and the judge use it. The report is on the run's page and in its artifact, and on a public repository anyone can read both.
- The `hard-file` cases ask about made-up PDF, Word, Excel, and CSV files in `ai/eval/datasets/files/`, which go through the service's own reader and chunker. They cover similar invoices, sums, an amended contract, exceptions, typos, and details a file does not hold.
- Every real failure becomes a new case, rebuilt with made-up data. Never copy a client's file or question into the repository.
- Never write expected answers or change the baseline from model output. Raise `version` in `dataset.json` with every change to a case.

### Why It Works This Way

- **Prepared on the first question,** not on upload: no cost and no data sent for files nobody asks about. The first answer waits longer.
- **Separate service and database:** slow AI calls stay off the API, and each service owns its data ([TD-011](decisions.md#td-011---ai-service-and-embedding-storage)). Deletes need an outbox.
- **PostgreSQL for all search:** a separate vector or search engine would split isolation and deletion over two systems.
- **Simple daily budgets:** one query on usage data. Reserving each call's cost first was dropped as too complex.

## Architecture

| Component | Responsibility |
| --- | --- |
| Laravel Backend | Identity, authorization, application data, and business rules. |
| TypeScript AI service | Ingestion, embeddings, retrieval, model calls, and AI usage. |
| AI orchestrator (planned) | Coordinates model calls, retrieval, and approved tool calls. |
| Laravel MCP server | Exposes approved Backend capabilities to external MCP clients. |
| MCP client (planned) | Connects Sendocs to approved external MCP servers. |

The services communicate only through authenticated HTTP contracts. Neither service reads the other's database.

```text
Browser ----------------------> Laravel Backend
                                      |
External MCP Client <---- MCP -------+---- Backend services and policies
                                      |
                              authenticated HTTP
                                      |
                                      v
                               TypeScript AI
                               /            \
                            RAG          Orchestrator
                                           |
                                  Backend tool contracts

TypeScript AI ---- MCP client ---- External MCP servers
```

The inbound MCP server belongs in Laravel, where identity, resource ownership, and domain policies are enforced. The AI orchestrator remains in the TypeScript service. Both use Backend-owned application services: MCP handlers call them directly; the AI service calls them through authenticated internal HTTP contracts. Do not duplicate business logic, expose internal endpoints publicly, or let the AI service access Laravel classes or its database.

### Orchestration and Tools

The orchestrator coordinates retrieval and tool calls using trusted context supplied by the Backend. Each tool has a stable name, validated input, bounded output, and a defined permission requirement.

Backend owns tools that read or change Sendocs data. Tool arguments must never supply or override the authenticated user or resource ownership. Every operation checks current account status, ownership, and the applicable domain policy.

**Planned native tools**

| Area | Tools |
| --- | --- |
| Requests | `requests.list`, `requests.get`, `requests.create`, `requests.update`, `requests.delete`, `requests.revoke` |
| Files | `documents.list_files`, `documents.get_file`, `documents.delete_file` |
| Account (read-only) | `account.get_profile`, `account.get_billing`, `account.get_usage`, `account.list_invoices` |
| Sendocs | `system.get_about`, `system.search_help`, `system.get_contact`, `system.send_message` |

In Sendocs a document is an uploaded file, so the Files tools cover documents. These are planned capabilities, not existing public API endpoints. Lists and content must be bounded. File operations verify parent-document ownership and use supported upload and cleanup flows. Account tools are read-only. Feedback and problem reports are one message to the contact inbox, not a ticket system.

Tools that change data need their own OAuth scope and are labelled as writes, so the AI app can ask the owner before each call. The server does not confirm single actions: the owner accepted on 2026-12-31 that only the AI app's own prompt stands before a deletion. A tool call or OAuth consent is not confirmation of an individual action.

### Knowledge and Models

RAG supplies evidence; it does not make authorization decisions. The Backend limits retrieval to ready documents in the selected request. The AI service filters chunks using owner, request, and document identifiers supplied by the Backend.

Embeddings use PostgreSQL `REAL[]` and cosine similarity; `pgvector` is optional (TD-011). Model providers use the Vercel AI SDK. Provider credentials stay in the AI service. Answers cite retrieved sources and report when evidence is insufficient.

### Model Context Protocol (MCP)

MCP is an integration protocol, not a separate business-logic layer. See the [Laravel MCP](https://laravel.com/docs/13.x/mcp) and [Passport](https://laravel.com/docs/13.x/passport) documentation.

**Inbound server**

The Backend serves MCP at `/mcp` with the official `laravel/mcp` package, over HTTPS using Streamable HTTP. It is on the API's own address; the web app's proxy does not forward it. The user comes from the validated token, never from tool arguments.

- `MCP_ENABLED` turns it on. It is off by default, and then every MCP route answers `404`. [production.md](production.md#mcp-server) has the setup steps.
- Every call needs an OAuth access token with the `mcp:use` scope. A missing, invalid, expired, or revoked token gets `401`, a token without the scope `403`. The owner cookie is not accepted.
- Limit: 120 calls per minute per owner.
- Tools that change data also need the `mcp:write` scope, which the approval page spells out. Without it an app neither sees nor can call them. An app connected before a scope was offered must connect again to get it.
- `requests_create` follows the same validation, plan limits, and quota as the web app, and returns the client link once. The AI app therefore sees that link.
- `requests_update` renames a request, its items that have no file yet, or both, all or nothing. Once the client link was opened it refuses with a warning, and saves only when called again with `evenIfOpened`, which the AI app must send only after the owner agrees. The server cannot check that the owner was asked. It cannot add or remove items or change the link's expiry.
- `requests_revoke` turns off a request's client link for good, as the web app does, and keeps its files.
- `requests_delete` deletes a request with its files, exactly as the web app does, but only after the owner confirms. The first call deletes nothing: it has the AI app show the owner a form ([MCP elicitation](https://modelcontextprotocol.io/specification/2026-07-28/client/elicitation)) to type the request's title, and the app calls again with the answer. The question is encrypted, tied to the owner and the request, and expires after 10 minutes. An app that cannot show forms gets an error, and the owner deletes in the web app instead.
- `documents_list_files` returns the details of the owner's uploaded files, newest first, with the item and request each belongs to. Like `requests_get`, it needs no extra scope and never returns contents or a download link.
- `documents_get_file` returns the text of one uploaded file, never the file itself, a link, or a storage path. It needs the `mcp:files` scope and the owner's permission for that file; see File Access below.
- `documents_delete_file` deletes one uploaded file, exactly as the web app does, and needs `mcp:write`. It asks the owner with the same form as `requests_delete`, where they type the name of the item, because the client chose the file's name.
- `account_get_profile`, `account_get_billing`, and `account_get_usage` are read-only and need the `mcp:account` scope. They return the name, email address, plan, subscription status, and usage, never payment details or Stripe ids.
- `account_list_invoices`, under the same scope, asks Stripe for the owner's latest 10 invoices and returns the number, date, and amount of the paid ones, never a link or the invoice file.
- `system_get_about` and `system_get_contact` describe Sendocs, its plan limits, and how to reach the team.
- `system_search_help` searches the landing page FAQ by keyword. The API keeps a plain-text copy in `api/resources/faq.json`; a web test fails when the two differ, so change both together.
- `system_send_message` needs `mcp:write` and sends the owner's message to the inbox the Contact page uses, from the owner's own name and email address. An owner can send 5 an hour.
- `requests_list` and `requests_get` return the owner's requests with item and file details, never a download link. They run the same owner-scoped queries as the web app, so another owner's request is reported as not found.
- MCP tool names use underscores, because several AI providers reject the dots used in the planned names above.

**File access**

- A permission binds one owner, one app (the OAuth client of the token), and one version of one file (document id and `sha256`). It is stored in `mcp_file_permissions`, unique per owner, app, and document, and has no expiry.
- It is checked on every call, and again just before the text is returned. Until it exists the app gets no text, page count, or reading error, and Sendocs does not send the file to its own AI provider.
- The first call for a file asks the owner. An app that can show forms gets a form that names the app, its redirect host, the file, and the request.
- An app that cannot show forms gets a warning with a `confirmationId`, and must call again with it after the owner agrees. The owner chose this on 2026-12-31, knowing that the server cannot check that the owner was asked. An app that can show forms cannot use it.
- Each question is stored in `mcp_file_questions`, expires after 10 minutes, and works once, for the same owner, app, and file.
- Using a question and saving its permission happen in one transaction that locks the owner's row. Disconnecting the app, or removing one file from it, takes the same lock and removes the permissions and open questions, so a removed permission never comes back.
- Deleting the document, request, app, or account removes both by cascade. A file uploaded again is a new document and asks again.
- The text is what Ask AI extracted ([Ask AI](#ask-ai)). A file that is not prepared yet is prepared after the owner allows it, which also turns on Ask AI for it; meanwhile the tool says to try again in a few minutes. If the last try failed, it says so and starts a new one, within the retry limit under [Enabling and Ingestion](#enabling-and-ingestion). If the file has waited 10 minutes, it tells the owner to contact support if the file stays unavailable. A long wait usually means the `ai` queue or the AI service is down ([production.md](production.md#ai-service-on-shared-hosting)). Long files come in parts, with an encrypted `nextCursor` tied to the app and file.
- The text is in its own `fileText` field, beside a notice that a client wrote it. This does not stop every injection: an app with other tools, such as email, could still be tricked into sharing the text, and the approval page says so.
- Limits per owner: 30 reads per minute and 20 questions per hour. Reads use no Ask AI question.
- Each question, answer, and read is logged with the owner, app, and document ids, never the text.

**Client compatibility**

| Scope | Tools it adds |
| --- | --- |
| `mcp:use` | `requests_list`, `requests_get`, `documents_list_files`, `system_get_about`, `system_search_help`, `system_get_contact` |
| `mcp:write` | `requests_create`, `requests_update`, `requests_revoke`, `requests_delete`, `documents_delete_file`, `system_send_message` |
| `mcp:files` | `documents_get_file` |
| `mcp:account` | `account_get_profile`, `account_get_billing`, `account_get_usage`, `account_list_invoices` |

- **ChatGPT** (tested 2026-12-31): connects with OAuth and finds all 17 tools, and 14 work. It did not show the confirmation form, so both delete tools refused and deleted nothing; this is a limit of the client, and the owner deletes in the web app. `documents_get_file` kept answering "still reading" ([#344](https://github.com/saeedhosan/sendocs/issues/344)); it has not been tested again since the fix.
- **MCP TypeScript client 2.6.0** with protocol `2026-07-28` (tested 2027-01-01 on a local server): shows the form, and both deletes work. Cancelling, declining, or typing the wrong name deletes nothing.
- An app on an older protocol version does not say on each call that it can show forms, so it is treated as one that cannot.

**Authentication**

Remote MCP clients need bearer-token authentication; the browser's same-origin cookie and CSRF flow is not suitable.

- **OAuth (primary):** Laravel Passport ([TD-012](decisions.md#td-012---oauth-for-mcp-clients)) with Authorization Code + PKCE. The flow is below.
- **Personal access tokens (optional):** Laravel Sanctum tokens can support clients that require manual bearer-token setup. Treat them as user-managed API keys: show the secret once, restrict their use, and allow revocation. Sanctum is not currently installed.

**OAuth flow**

1. A call to `/mcp` without a token gets `401` with the address of the metadata under `/.well-known/`, which lists the endpoints below.
2. The client registers itself at `POST /oauth/register` (10 per minute per IP). Redirect URIs must be HTTPS, HTTP on the client's own computer, or the `cursor` or `vscode` scheme.
3. The client opens `GET /oauth/authorize` in the browser, which redirects to `/connect-app` in the web app. The owner signs in as usual and approves or denies.
4. The page reads and answers the request at `/api/v1/mcp/authorization`, with the owner cookie and CSRF token (30 per minute per owner). Both calls validate the client, redirect URI, scope, and PKCE challenge; only `S256` is accepted.
5. The client exchanges the code at `POST /oauth/token` (60 per minute per IP). Access tokens last 1 hour and refresh tokens 30 days; each refresh token works once.

**Disconnecting**

- The owner lists connected apps at `GET /api/v1/account/connected-apps` and disconnects one with `DELETE /api/v1/account/connected-apps/{appId}`, which also forgets the files it was allowed to read. The list names those files, and `DELETE /api/v1/account/connected-apps/{appId}/files/{documentId}` removes one, so the app must ask again. All three work while `MCP_ENABLED` is off, so access can always be removed. An app counts as connected while it holds a usable refresh token.
- Changing or resetting the password keeps apps connected; the owner disconnects an app they no longer trust. Deleting an account deletes its tokens.

Laravel MCP's documented Passport integration uses one `mcp:use` scope, which Sendocs keeps for reading; `mcp:write`, `mcp:files`, and `mcp:account` are added on top. Sendocs policies must enforce resource-level permissions on every call. Token abilities, if used with Sanctum, are an additional restriction. Invalid, expired, revoked, or suspended-user credentials fail closed. Rate-limit dynamic client registration and validate redirect URIs.

**Public guide**

The web app explains how to connect and what an app can do at `/docs/mcp`, linked from the public header and footer, the landing page (never the client portal), and the Connected apps page. Change it when the tools, their permissions, or the server address (`mcpUrl` in `web/src/config/app.ts`) change.

**Outbound client**

The outbound MCP client is separate from the inbound server. Add it only for approved integrations, with explicit per-user connection and credential handling. Treat remote tools and results as untrusted.

The outbound client is not implemented.

## Data and Security

| Data | Owner |
| --- | --- |
| Users, sessions, requests, documents, and file metadata | Backend database |
| Conversations, ingestion state, and deletion outbox | Backend database |
| Chunks, embeddings, deletion records, and AI usage | AI database |
| File contents | Private object storage |

The AI service receives trusted resource scope and the file itself for authorized ingestion. It must not store storage keys or decide document access.

Treat model output, document content, and external tool results as untrusted. Validate inputs, enforce ownership in the service that owns each resource, apply least privilege and execution limits, and fail closed when authorization cannot be verified. Never log prompts, document contents, credentials, or signed URLs.

## Development

1. Maintain the current Ask AI and retrieval implementation.
2. Introduce orchestration around the existing answer flow.
3. Define Backend-owned tool contracts and bounded execution.
4. Implement native tools in Laravel using existing application services and policies.
5. Add Laravel MCP adapters for approved tools.
6. Add Passport OAuth; consider Sanctum tokens only if manual bearer-token setup is needed.
7. Add an outbound MCP client only when a concrete integration requires it.

Do not add another service or a general agent framework without a demonstrated need.

## Testing

- **Unit:** retrieval ranking, scope filters, citation mapping, tool schemas, and execution limits.
- **Integration:** authenticated Backend-to-AI requests, ingestion, retrieval, and deletion across service boundaries.
- **Authorization:** cross-owner and cross-resource access is denied; missing or invalid context fails closed.
- **MCP:** OAuth discovery and PKCE, token validation and revocation, registration rate limits, and policy enforcement.
- **Writes:** tools that change data are refused without the write scope and carry the right hints.
- **Privacy:** prompts, document contents, credentials, and signed URLs never appear in logs.

## Open Questions

- Which model capabilities must all supported providers implement?
- Which external MCP integrations justify an outbound client?

Record lasting decisions in [decisions.md](decisions.md).
