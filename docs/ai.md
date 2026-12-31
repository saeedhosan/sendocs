# AI Architecture - Technical Design

Sendocs uses AI to help owners understand and work with their documents. This document describes the current implementation and planned architecture. Planned capabilities are not implemented features.

References:
[Ask AI](ask-ai.md),
[Technical Design](design.md),
[Development](development.md),
[TD-011](decisions.md#td-011---ai-service-and-embedding-storage)

## Scope

- Current AI service and its boundaries.
- Planned orchestration, tools, and MCP integration.
- AI-specific security and testing requirements.

Ask AI endpoints, ingestion, retrieval, and UI are documented in [ask-ai.md](ask-ai.md). Authentication and authorization are documented in the relevant API documents.

## Current Implementation

[Ask AI](ask-ai.md) is the current AI feature:

- The Backend authenticates the owner, checks document access and readiness, and enforces quotas and rate limits.
- The browser calls the Backend. The Backend calls the internal TypeScript AI service over authenticated HTTP.
- The AI service extracts content, creates embeddings, retrieves relevant chunks, and streams cited answers.
- The Backend owns conversations, ingestion state, question counts, and the deletion outbox.
- The AI service owns chunks, embeddings, deletion records, and AI usage events.

The current system has no general tool execution. Questions about the files themselves need no tool: the Backend sends the request's file list with the question (see [ask-ai.md](ask-ai.md)).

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
- Using a question and saving its permission happen in one transaction that locks the owner's row. Disconnecting the app takes the same lock and removes its permissions and open questions, so a removed permission never comes back.
- Deleting the document, request, app, or account removes both by cascade. A file uploaded again is a new document and asks again.
- The text is what Ask AI extracted ([ask-ai.md](ask-ai.md)). A file that is not prepared yet is prepared after the owner allows it, which also turns on Ask AI for it; meanwhile the tool says to try again. Long files come in parts, with an encrypted `nextCursor` tied to the app and file.
- The text is in its own `fileText` field, beside a notice that a client wrote it. This does not stop every injection: an app with other tools, such as email, could still be tricked into sharing the text, and the approval page says so.
- Limits per owner: 30 reads per minute and 20 questions per hour. Reads use no Ask AI question.
- Each question, answer, and read is logged with the owner, app, and document ids, never the text.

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

- The owner lists connected apps at `GET /api/v1/account/connected-apps` and disconnects one with `DELETE /api/v1/account/connected-apps/{appId}`, which also forgets the files it was allowed to read. Both work while `MCP_ENABLED` is off, so access can always be removed. An app counts as connected while it holds a usable refresh token.
- Changing or resetting the password keeps apps connected; the owner disconnects an app they no longer trust. Deleting an account deletes its tokens.

Laravel MCP's documented Passport integration uses one `mcp:use` scope, which Sendocs keeps for reading; `mcp:write`, `mcp:files`, and `mcp:account` are added on top. Sendocs policies must enforce resource-level permissions on every call. Token abilities, if used with Sanctum, are an additional restriction. Invalid, expired, revoked, or suspended-user credentials fail closed. Rate-limit dynamic client registration and validate redirect URIs.

**Public guide**

The web app explains how to connect and what an app can do at `/docs/mcp`, linked from the public footer (never the client portal) and the Connected apps page. Change it when the tools, their permissions, or the server address (`mcpUrl` in `web/src/config/app.ts`) change.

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

The AI service receives trusted resource scope and short-lived file URLs for authorized ingestion. It must not store storage keys or decide document access.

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
