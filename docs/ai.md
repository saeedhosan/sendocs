# AI Architecture - Technical Design

Sendocs uses AI to help owners understand and work with their documents. This document describes the current AI foundation and the intended architecture. Planned capabilities are not claims about implemented features.

References:
docs/ask-ai.md,
docs/design.md,
docs/development.md,
docs/decisions.md (TD-011)

## Scope

**In Scope**

- AI service responsibilities and service boundaries.
- Target orchestration, retrieval, and tool architecture.
- Model providers and MCP integration.
- Security and development direction.

**Out of Scope**

- Current Ask AI endpoints, ingestion, and UI; see [ask-ai.md](ask-ai.md).
- Authentication and authorization details; see the relevant API documents.
- Subscription plans and quotas; see [subscription.md](subscription.md).
- General-purpose agents, workflow builders, and integration marketplaces.

## Current Foundation

The current implementation is [Ask AI](ask-ai.md):

- Owners ask questions about documents explicitly enabled for AI.
- The Backend API authenticates the owner, checks document access and readiness, and enforces quotas and rate limits.
- The browser calls Backend; Backend calls the internal TypeScript AI service over authenticated HTTP.
- The AI service ingests documents, creates embeddings, retrieves relevant chunks, and streams cited answers.
- Backend owns conversations, ingestion state, question counts, and the deletion outbox. The AI service owns chunks, embeddings, deletion records, and AI usage events.

The current implementation does not include a general tool registry, multi-step tool execution, or MCP support.

## Architecture

**Responsibilities**

- **Backend API** - authentication, authorization, document metadata, business rules, quotas, and application data.
- **AI service** - ingestion, embeddings, retrieval, model calls, and AI usage data.
- **AI orchestrator (planned)** - coordinates model calls, retrieval, and approved tool execution.
- **Backend MCP server (planned)** - exposes selected Sendocs capabilities to external MCP clients using Laravel's `laravel/mcp` package.
- **AI-service MCP client (planned)** - connects to explicitly approved external MCP servers when outbound integrations are introduced.

The Backend remains the owner of application identity, authorization, and domain behavior. The AI service remains a separate process and communicates with Backend only through authenticated HTTP contracts. Neither service reads the other's database.

**Target Design**

This is a logical design. The MCP server is part of the Laravel Backend; it does not require a new service. The AI orchestrator and retrieval system remain in the existing TypeScript AI service.

```text
Owner / External MCP Client
          |
          | HTTPS / MCP (OAuth or bearer token)
          v
   Laravel Backend API
          |
          +---- Authentication and authorization
          |
          +---- Laravel MCP Server (inbound)
          |          |
          |          v
          |    Backend application services
          |    and domain policies
          |
          +---- Authenticated internal HTTP
                     |
                     v
                TypeScript AI Service
                     |
              AI Orchestrator
                /       \\
               v         v
             RAG     Backend tool contracts
                     (authenticated HTTP)

   AI Service ---- MCP Client (outbound) ---- External MCP Servers
```

Inbound MCP tool handlers are thin adapters over Backend-owned application services and policies. The AI orchestrator invokes the corresponding Backend capabilities through explicit authenticated internal HTTP contracts. These are separate transport adapters over the same domain behavior, not a shared executable registry across PHP and TypeScript. Do not add a generic proxy or expose internal endpoints publicly. The AI service must not access the Backend database, call PHP classes, or duplicate Backend business rules.

### Orchestration and Tools

The orchestrator receives a validated request and trusted context from Backend, builds permitted conversation context, and coordinates retrieval or registered tools. It validates tool inputs, applies execution limits, and returns grounded results.

A native capability has a stable name, input schema, permission requirements, resource scope, and bounded result. Backend owns the implementation and business rules for capabilities that read or change Sendocs data. The AI service invokes these capabilities through authenticated internal HTTP contracts; the inbound Laravel MCP adapter invokes the same Backend application services directly. Neither adapter bypasses the owning service's authorization or lifecycle rules. Tools are not direct database access or unrestricted API proxies.

**Native Tool Set (planned)**

| Group | Tool | Operation |
| --- | --- | --- |
| Documents | `documents.list` | List the owner's documents with bounded pagination and supported filters. |
| Documents | `documents.get` | Read one document by ID, including metadata and available content. |
| Documents | `documents.create` | Create a document using supported document content. |
| Documents | `documents.update` | Update supported document fields or content. |
| Documents | `documents.delete` | Delete an owned document through the Backend deletion lifecycle. |
| Document requests | `requests.list` | List the owner's document requests with bounded pagination and supported filters. |
| Document requests | `requests.get` | Read one request and its details. |
| Document requests | `requests.create` | Create a document request using supported request fields. |
| Document requests | `requests.update` | Update supported fields on an owned request. |
| Document requests | `requests.delete` | Delete an owned request when its lifecycle permits. |
| Document files | `documents.list_files` | List files attached to an owned document. |
| Document files | `documents.get_file` | Read file metadata and available, bounded content. |
| Document files | `documents.upload_file` | Upload or attach a supported file to an owned document. |
| Document files | `documents.update_file` | Update supported metadata for an attached file. |
| Document files | `documents.delete_file` | Delete an attached file through the Backend cleanup lifecycle. |
| Account | `account.get_profile` | Read the authenticated owner's profile. |
| Account | `account.get_details` | Read the owner's account details and status. |
| Account | `account.get_billing` | Read the owner's billing and subscription information. |
| Account | `account.get_usage` | Read the owner's usage, limits, and consumption. |
| Account | `account.list_invoices` | List the owner's available invoices. |
| System | `system.get_about` | Read Sendocs product information. |
| System | `system.get_contact` | Read Sendocs support and contact information. |
| System | `system.submit_feedback` | Submit feedback on behalf of the authenticated owner. |
| System | `system.create_issue` | Submit a support issue or bug report. |

Document and document-request tools provide full CRUD operations. Document-file tools provide listing, reading, upload, metadata update, and deletion. Account tools are read-only. System information tools are read-only; feedback and issue submission are controlled write operations. This inventory defines planned native capabilities, not existing public endpoints.

Document and request listing must use bounded pagination and supported filters. Reads must return bounded content; metadata-only responses should be the default where appropriate, with content requested explicitly. Document and request creation and updates must use supported Backend contracts and existing lifecycle behavior. File uploads must use an explicitly supported upload flow and must not expose storage credentials or internal storage keys to the model. File reads must be bounded and respect file access rules. Every file operation must verify that the parent document and file belong to the authenticated owner. Request operations must enforce the request's ownership and lifecycle rules. Document, request, and file deletion must use their existing Backend deletion and cleanup lifecycles and require explicit user confirmation. Feedback and issue submissions must validate their inputs and follow the applicable confirmation policy.

The model may propose a tool call but cannot grant permission. The executor validates its schema and limits, derives owner and resource scope from trusted authenticated context, and delegates authorization and business rules to the service that owns the resource. Never trust user IDs or ownership supplied as model arguments.

### Knowledge and Models

RAG supplies evidence; it does not make authorization decisions. Backend currently limits retrieval to ready documents in the selected request. The AI service filters chunks by owner, request, and document identifiers supplied by the API.

Embeddings are stored as PostgreSQL `REAL[]` and ranked by cosine similarity in the AI service, as recorded in [TD-011](decisions.md#td-011---ai-service-and-embedding-storage). This is not pgvector.

Use the existing Vercel AI SDK provider integration. Keep provider credentials in the AI service, account for differences in model capabilities, and record usage without logging prompts, document contents, credentials, or signed URLs. Answers must cite retrieved sources and say when evidence is insufficient.

### Model Context Protocol (MCP)

MCP is a transport and interoperability layer, not a separate agent or business-logic layer. The implementation direction follows the [Laravel MCP documentation](https://laravel.com/docs/13.x/mcp) and [Laravel Passport documentation](https://laravel.com/docs/13.x/passport).

**Inbound Server**

The inbound MCP server belongs in the Laravel Backend and should use the official `laravel/mcp` package. This keeps external MCP access beside Sendocs identity, domain services, ownership checks, and authorization policies. Register the web MCP endpoint in Laravel and expose only explicitly approved tools. Do not host this server in the TypeScript AI service.

External clients connect to the Sendocs MCP endpoint over HTTPS using Streamable HTTP. The server resolves each request to the authenticated Sendocs user; tool arguments must never select or override the user identity.

**Authentication**

The current owner application uses same-origin cookie sessions and CSRF protection. Those browser credentials are not a suitable authentication mechanism for remote MCP clients. The MCP server needs a separate bearer-token authentication path.

- **Primary: OAuth 2.1 with Laravel Passport.** Use Laravel MCP's `Mcp::oauthRoutes()` integration and Passport authentication on the MCP route. The client discovers the authorization endpoints, opens the Sendocs authorization flow, and the user signs in and approves the connection before the client receives an access token. Follow the package's Authorization Code + PKCE flow and token validation behavior. Passport is not currently installed in the Backend.
- **Optional: personal access tokens with Laravel Sanctum.** For clients that support a manually supplied bearer token, Sanctum tokens can serve as user-managed Sendocs API keys. They should be named, shown only once at creation, revocable, and limited to the MCP use case. Sanctum is not currently installed in the Backend. Do not build a separate custom API-key format or store plaintext secrets.

Laravel MCP's documented Passport integration currently advertises a single `mcp:use` scope; it does not provide custom per-tool OAuth scopes. Treat that scope only as permission to use the MCP server. Enforce finer-grained access in Sendocs: every tool must check the authenticated user's current account status, resource ownership, and applicable domain policy. If Sanctum token abilities are used, they are an additional restriction, not a replacement for those checks. Revoked, expired, suspended, or otherwise invalid credentials must fail closed. Never expose the internal AI-service token.

The dynamic client-registration route exposed by the OAuth integration must be rate-limited. Configure redirect URI validation, token lifetimes and revocation, and the authorization/consent experience according to the package and Passport documentation. Do not assume that a client registration or OAuth consent grants access to every Sendocs resource.

**Authorization and Writes**

MCP tools use the same Backend application services and policies as first-party API operations. The authenticated principal is derived only from validated credentials. Never trust user IDs, ownership, or permission claims supplied as tool arguments.

MCP clients do not guarantee a consistent user-confirmation interface for consequential actions. Therefore, destructive tools and other high-impact writes must remain unavailable until Sendocs has a server-enforced confirmation mechanism or a verified client approval flow. A model-generated tool call or OAuth consent is not confirmation of an individual destructive action.

**Outbound Client**

The outbound MCP client is separate from inbound server authentication. It connects only to explicitly configured external MCP servers, with per-user account linking and credential storage designed for each integration. Treat remote tools and results as untrusted; validate schemas and require explicit connection and tool approval.

MCP is not implemented. The package and authentication drivers above are the planned direction, not current dependencies or working endpoints.

## Data and Security

| Data | Owner |
| --- | --- |
| Users, sessions, requests, documents, and file metadata | Backend database |
| Conversations, ingestion state, and deletion outbox | Backend database |
| Chunks, embeddings, deletions, and AI usage | AI database |
| File contents | Private object storage |

The AI service receives trusted resource scope from Backend and short-lived file URLs for authorized ingestion. It must not store underlying storage keys or become a source of truth for document access.

Treat model output, document content, and external tool results as untrusted. Validate inputs, derive scope from authenticated context, authorize each resource in its owning service, apply least privilege and execution limits, and fail closed when access cannot be verified. Account access is read-only. Document, request, and file operations are limited to their defined contracts; require explicit user confirmation for document, request, or file deletion and any other consequential write action. Never log secrets or signed URLs.

## Development

Implement incrementally:

1. Maintain the current Ask AI and retrieval foundation.
2. Introduce an orchestrator around the existing answer flow.
3. Add a shared tool contract, registry, and bounded executor.
4. Add native document, document-request, and document-file tools, read-only account tools, and Sendocs information and controlled feedback or issue submission tools.
5. Add the Laravel MCP package to the Backend and expose approved native capabilities through thin MCP adapters.
6. Add and verify Passport OAuth 2.1 for external clients; offer Sanctum personal access tokens only if there is a concrete need for manual bearer-token setup.
7. Add an outbound MCP client only after the internal tool system and per-integration credential handling are established.

Do not introduce additional services or a general agent framework without a demonstrated need.

## Testing

**Unit Tests**

- Chunking, embedding dimensions, and retrieval ranking.
- Owner, request, and document scope filtering.
- Citation mapping and insufficient-evidence handling.
- AI usage recording and error handling.

**Integration Tests**

- Authenticated Backend-to-AI service requests and trusted context.
- Ingestion, retrieval, and deletion across both service boundaries.
- Database constraints and failure recovery.

**Security Tests**

- Cross-owner, cross-document, cross-request, and cross-file access is denied.
- File operations verify parent-document ownership and request operations enforce request lifecycle rules.
- Missing or invalid authorization context fails closed.
- Model output and document content cannot bypass tool permissions.
- Secrets, prompts, document contents, and signed URLs are not logged.

**Planned Tool and MCP Tests**

- Validate tool schemas, permissions, resource scope, and execution limits.
- Verify OAuth discovery, Authorization Code + PKCE, token validation, revocation, and rate limits on dynamic client registration.
- Verify Sanctum tokens, if supported, are scoped, revocable, and rejected after expiry or account suspension.
- Verify MCP requests enforce current user status, resource ownership, and Backend policies.
- Keep destructive and consequential write tools disabled until a server-enforced confirmation mechanism is tested.

## Open Questions

- Which model capabilities should be required versus handled by provider adapters?
- Which Passport and Sanctum token lifetimes and account-level controls should apply to MCP credentials?
- What server-enforced confirmation mechanism should protect destructive and consequential MCP operations?
- Which external MCP integrations, if any, justify implementing the outbound client?

Record lasting architecture decisions in [decisions.md](decisions.md).
