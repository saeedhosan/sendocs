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
- **MCP server/client (planned)** - expose Sendocs tools to external clients and connect to approved external tools.

The services communicate only through authenticated HTTP contracts. Neither service reads the other's database.

**Target Design**

This is a logical design. The orchestrator and tool system extend the existing AI service; they do not require another service.

```text
Owner -> Sendocs Application -> Backend API
                                  |
                         authenticated HTTP
                                  |
                                  v
                             AI Service
                                  |
                           AI Orchestrator
                            /     |      \
                           v      v       v
                         RAG   Tool Registry  MCP Client
                                / Executor   (outbound)
                                   |
                          +--------+--------+
                          |                 |
                          v                 v
                    AI capabilities   Backend internal API
                                      (when required)


External MCP Client <-> MCP Server -> Tool Registry
                                  (inbound)
```

Tools that need Backend-owned data or behavior must call an explicitly defined internal API contract. AI-service code must not access the Backend database, call PHP classes, or duplicate Backend business rules. Add internal contracts only when a concrete capability requires them.

### Orchestration and Tools

The orchestrator receives a validated request and trusted context from Backend, builds permitted conversation context, and coordinates retrieval or registered tools. It validates tool inputs, applies execution limits, and returns grounded results.

A tool has a stable name, input schema, handler, permission requirements, resource scope, and bounded result. Native tools are registered capabilities executed by the AI service through explicit service contracts. They are not direct database access or unrestricted API proxies.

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

MCP is an adapter around the shared tool system, not a separate agent or business-logic layer.

- **Server (inbound):** exposes selected Sendocs tools to external MCP clients. It must reuse the same tool handlers and authorization rules.
- **Client (outbound):** connects to explicitly configured external MCP servers. Treat remote tools and results as untrusted; validate schemas and require explicit connection and tool approval.

MCP is not implemented. External-client authentication remains an open decision: the current owner API uses same-origin cookies and CSRF and does not provide general-purpose API tokens. Never expose the internal service token or trust an owner identifier supplied as a tool argument.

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
5. Expose only approved native tools through an MCP server.
6. Consider an MCP client after the internal tool system is established.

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
- Verify MCP clients cannot access unapproved tools or resources.
- Test explicit approval for any future write-capable operation.

## Open Questions

- Which model capabilities should be required versus handled by provider adapters?
- Which authentication flow should external MCP clients use?
- Should any tools support writes, and what confirmation should they require?

Record lasting architecture decisions in [decisions.md](decisions.md).
