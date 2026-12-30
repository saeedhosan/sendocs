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

The read-only [document tools](#document-tools) exist behind a flag that is off by default. Ask AI does not use them yet, and there is no MCP support.

## Architecture

| Component | Responsibility |
| --- | --- |
| Laravel Backend | Identity, authorization, application data, and business rules. |
| TypeScript AI service | Ingestion, embeddings, retrieval, model calls, and AI usage. |
| AI orchestrator (planned) | Coordinates model calls, retrieval, and approved tool calls. |
| Laravel MCP server (planned) | Exposes approved Backend capabilities to external MCP clients. |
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
                               /           \\
                            RAG          Orchestrator
                                           |
                                  Backend tool contracts

TypeScript AI ---- MCP client ---- External MCP servers
```

The inbound MCP server belongs in Laravel, where identity, resource ownership, and domain policies are enforced. The AI orchestrator remains in the TypeScript service. Both use Backend-owned application services: MCP handlers call them directly; the AI service calls them through authenticated internal HTTP contracts. Do not duplicate business logic, expose internal endpoints publicly, or let the AI service access Laravel classes or its database.

### Orchestration and Tools

The orchestrator coordinates retrieval and tool calls using trusted context supplied by the Backend. Each tool has a stable name, validated input, bounded output, and a defined permission requirement.

Backend owns tools that read or change Sendocs data. Tool arguments must never supply or override the authenticated user or resource ownership. Every operation checks current account status, ownership, and the applicable domain policy.

#### Document Tools

`documents.list` and `documents.get` are implemented, read-only, and turned off unless `AI_DOCUMENT_TOOLS=true`. The Backend and the AI service both read the flag. The Backend refuses every call while it is off; the AI service offers no tools to a model.

| Tool | Arguments | Result |
| --- | --- | --- |
| `documents.list` | none | `documents`: `id`, `label`, `fileName`, `status`; at most 50, else `truncated` is true |
| `documents.get` | `documentId` | `document`: the same fields plus `mimeType`, `sizeBytes`, `uploadedAt` |

- **Call:** the AI service sends `POST /internal/v1/tools/{name}` with `AI_SERVICE_TOKEN` and an `X-Tool-Context` header. The web proxy does not forward `/internal`, but an API served on its own public domain exposes it, so the flag, token, and context must protect every call on their own.
- **Context:** the Backend issues it with `ToolContext::issue()`: an encrypted token naming the owner and one request, valid for 5 minutes. The AI service cannot read or change it, and it is never shown to a model.
- **Access:** each call loads the account and the owner's request again. Only documents of that request that are enabled for Ask AI are found.
- **Arguments:** unknown ones, such as an owner or request id, are refused with `422 validation_failed`.
- **Failures:** `401 unauthenticated` or `invalid_tool_context`, `403 tools_disabled`, `404 not_found`. A model sees only the code.
- **Contents:** no file text, storage key, checksum, or download link is ever returned. Labels and file names are untrusted text.
- **Model names:** providers allow no dots, so a model sees `documents_list` and `documents_get`.

The orchestrator will pass the context to `documentTools()` in `ai/app/services/document-tools.ts`, which returns the tools for one question.

**Planned native tools**

| Area | Tools |
| --- | --- |
| Documents | `documents.create`, `documents.update`, `documents.delete` |
| Requests | `requests.list`, `requests.get`, `requests.create`, `requests.update`, `requests.delete` |
| Files | `documents.list_files`, `documents.get_file`, `documents.upload_file`, `documents.update_file`, `documents.delete_file` |
| Account (read-only) | `account.get_profile`, `account.get_details`, `account.get_billing`, `account.get_usage`, `account.list_invoices` |
| Sendocs | `system.get_about`, `system.get_contact`, `system.submit_feedback`, `system.create_issue` |

These are planned capabilities, not existing public API endpoints. Lists and content must be bounded. File operations verify parent-document ownership and use supported upload and cleanup flows. Account tools are read-only. Feedback and issue submission validate input and follow the applicable write policy.

Deletion and other consequential writes must remain unavailable through MCP until a server-enforced confirmation mechanism or verified client approval flow exists. A model tool call or OAuth consent is not confirmation of an individual action.

### Knowledge and Models

RAG supplies evidence; it does not make authorization decisions. The Backend limits retrieval to ready documents in the selected request. The AI service filters chunks using owner, request, and document identifiers supplied by the Backend.

Embeddings use PostgreSQL `REAL[]` and cosine similarity; `pgvector` is optional (TD-011). Model providers use the Vercel AI SDK. Provider credentials stay in the AI service. Answers cite retrieved sources and report when evidence is insufficient.

### Model Context Protocol (MCP)

MCP is an integration protocol, not a separate business-logic layer. See the [Laravel MCP](https://laravel.com/docs/13.x/mcp) and [Passport](https://laravel.com/docs/13.x/passport) documentation.

**Inbound server**

Use the official `laravel/mcp` package in the Laravel Backend. Expose approved tools over HTTPS using Streamable HTTP. Resolve the user from validated credentials; never trust identity or permissions in tool arguments.

**Authentication**

Remote MCP clients need bearer-token authentication; the browser's same-origin cookie and CSRF flow is not suitable.

- **OAuth (primary):** Laravel Passport with Laravel MCP's `Mcp::oauthRoutes()` integration and Authorization Code + PKCE. The user signs in to Sendocs and authorizes the client. Passport is not currently installed.
- **Personal access tokens (optional):** Laravel Sanctum tokens can support clients that require manual bearer-token setup. Treat them as user-managed API keys: show the secret once, restrict their use, and allow revocation. Sanctum is not currently installed.

Laravel MCP's documented Passport integration uses one `mcp:use` scope, not per-tool scopes. Sendocs policies must enforce resource-level permissions on every call. Token abilities, if used with Sanctum, are an additional restriction. Invalid, expired, revoked, or suspended-user credentials fail closed. Rate-limit dynamic client registration and validate redirect URIs.

**Outbound client**

The outbound MCP client is separate from the inbound server. Add it only for approved integrations, with explicit per-user connection and credential handling. Treat remote tools and results as untrusted.

Neither MCP direction nor Passport/Sanctum authentication is currently implemented.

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
- **Writes:** destructive and consequential tools remain disabled until confirmation is enforced and tested.
- **Privacy:** prompts, document contents, credentials, and signed URLs never appear in logs.

## Open Questions

- Which model capabilities must all supported providers implement?
- What token lifetimes and account controls should apply to MCP credentials?
- What server-enforced confirmation flow should protect consequential writes?
- Which external MCP integrations justify an outbound client?

Record lasting decisions in [decisions.md](decisions.md).
