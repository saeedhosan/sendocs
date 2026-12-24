# AI Architecture - Technical Design

Sendocs is evolving its document assistant into an AI-native document experience. The goal is to let an owner understand and work with documents through AI, while keeping the existing application and domain services as the source of truth.

The target AI architecture is built around one **AI Orchestrator**. It coordinates model calls, knowledge retrieval, and tool execution. RAG supplies document knowledge, while a shared tool system provides native and approved external actions. MCP adapters expose approved tools to external clients and import approved remote tools; they reuse the tool system rather than duplicate business logic.

This document describes the current foundation and the intended direction. Planned capabilities are not claims about what the application already implements.

References:
- [Ask AI](ask-ai.md) - current document Q&A, ingestion, retrieval, streaming, and AI service design.
- [Design](design.md) - application architecture, data ownership, and security boundaries.
- [Decisions](decisions.md) - recorded architectural decisions.

## Goals

- Make documents useful through understanding, retrieval, and grounded answers.
- Let the assistant complete document tasks by calling explicit application capabilities.
- Keep answers traceable to their source documents.
- Allow different model providers without coupling application behavior to one provider.
- Connect Sendocs to external AI clients and tools through MCP.
- Keep the architecture small and modular while the project is open source and experimental.

## Non-goals

- A general-purpose autonomous agent or unrestricted code execution.
- A workflow builder, agent marketplace, or integration marketplace.
- Replacing the existing Laravel application or document domain services.
- Moving business rules into prompts or model-generated code.
- Introducing separate microservices for every AI capability.
- Building enterprise workspace, billing, or multi-tenant infrastructure as a prerequisite for AI features.

## Current Foundation

The current implementation is the Ask AI feature described in [Ask AI](ask-ai.md):

- Owners can ask questions across ready documents in one request; the UI also supports a conversation for an individual uploaded document.
- The owner explicitly enables ingestion for a document before its content is sent for indexing.
- The Laravel API authenticates the owner, enforces CSRF on writes, checks ownership and readiness, and applies question quotas and rate limits.
- The browser calls the Laravel API only. The API calls the internal TypeScript AI service over authenticated HTTP.
- The AI service downloads the authorized file through a short-lived URL, extracts and chunks content, creates embeddings, retrieves relevant chunks, and streams answers with citation references.
- Conversations, question counts, ingestion state, and the AI deletion outbox are owned by the Laravel database. Chunks, deletion records, and AI usage events are owned by the AI database.
- Document, request, and owner deletion is propagated to the AI service through the outbox.

The current assistant does not yet have a general tool registry, multi-step tool execution, or MCP support. Its existing citation checks validate citation references; they are not a claim-by-claim semantic proof of every statement.

See [Ask AI](ask-ai.md) for the current endpoints, data model, ingestion lifecycle, provider configuration, retrieval behavior, and security details.

## Target Architecture

The application remains the entry point and owns authentication, authorization, document access, and business rules. The AI Orchestrator coordinates the AI work and delegates to capabilities.

```text
Owner / external MCP client
          |
          v
     Sendocs Application
  Web UI -> Laravel API
          |  auth, CSRF, ownership,
          |  quotas, document lifecycle
          |
          | authenticated internal HTTP
          v
       AI Service
    AI Orchestrator
  context, model, execution
          |
     +----+---------+
     |              |
     v              v
    RAG        Tool Registry
 retrieval     + Executor
     |              |
     |        +-----+------+
     |        |            |
     |        v            v
     |   AI capabilities  Laravel internal
     |                    tool/API contracts
     |                         |
     +-------------------------+
                               v
                    Existing domain services
                    documents, storage, access

 External MCP client <-> MCP Server adapter
                         (exposes approved tools)

 External MCP servers <-> MCP Client adapter
                         (imports approved tools)
```

This is a logical architecture, not a deployment diagram. The existing TypeScript AI service is the intended home for the orchestrator, RAG capability, shared tool registry, and execution coordinator. The Laravel API remains the authenticated application boundary and source of truth for owner identity, document metadata, access checks, and business operations. When a tool needs Laravel-owned behavior, its handler must call a deliberately defined, authenticated internal API contract; TypeScript code must not reach into Laravel classes or its database. RAG operations remain in the AI service. MCP server and client adapters expose or consume the shared tool contract; they do not implement document business logic.

### Application and API

The Laravel API remains responsible for:

- Authenticating the owner through the existing session-cookie flow and enforcing CSRF on writes.
- Authorizing access to requests and documents before AI work begins.
- Resolving the exact document ids and short-lived file URLs the AI service may use.
- Enforcing application-level question quotas and rate limits.
- Supplying trusted owner and resource scope to the AI service over the existing service-token-protected connection.
- Persisting conversations and question counts, and relaying streamed events.
- Owning document lifecycle and deletion propagation.
- Providing any future Laravel-owned tool operation through an explicit internal API contract with its own validation and authorization.

The browser must not receive the internal AI service token, file storage keys, or call internal AI endpoints directly.

### AI Orchestrator

The orchestrator is the coordination layer for an AI request. It should:

1. Receive a validated request and trusted execution context from the API.
2. Build the conversation context from server-owned history and permitted resources.
3. Decide whether the request needs knowledge retrieval, native tools, external tools, or a combination.
4. Validate proposed tool calls and execute only registered, permitted tools.
5. Return a response with citations and a trace of completed tool calls.
6. Stop safely when evidence is insufficient, a policy denies an action, or an execution limit is reached.

The orchestrator coordinates work; it does not own documents, permissions, storage, or other application data.

### Model Providers

Model access stays behind a provider abstraction.

- Keep provider-specific configuration and credentials in the AI service.
- Let the orchestrator request chat, structured output, and embeddings through explicit model capabilities.
- Do not assume every provider supports every capability, such as tool calling, vision, or embeddings.
- Keep embedding model and dimensions consistent for a given indexed collection.
- Make provider selection configurable without changing document or tool business logic.
- Record provider, model, token usage, latency, and cost without logging document text, prompts, credentials, or signed URLs.

The current implementation uses the Vercel AI SDK and provider configuration described in [Ask AI](ask-ai.md). The abstraction should build on that foundation rather than introduce a second model integration layer.

## Capabilities

### Knowledge and RAG

RAG provides evidence to the orchestrator. It is not a separate agent and does not decide which business actions are allowed.

The knowledge capability is responsible for:

- Extracting and indexing explicitly enabled documents.
- Retrieving chunks within the resource scope supplied by the API.
- Returning source metadata needed for citations.
- Applying retrieval limits and context budgets.
- Reporting when no sufficiently relevant evidence is available.

The current retrieval scope is one request: Laravel resolves the ready document ids for that request and the AI service filters chunks by owner, request, and those document ids. It does not search across requests or an arbitrary owner-wide library. Broader scopes must be added deliberately, with matching API authorization and retrieval filters. The AI database stores embeddings as PostgreSQL `REAL[]` values and ranks matching chunks by cosine similarity in the AI service, as recorded in [TD-011](decisions.md#td-011---ai-service-and-embedding-storage); this is not pgvector or database-native vector indexing.

Answers about document contents must be grounded in retrieved evidence. Citations must refer to sources actually returned by retrieval; the model must not invent document ids, page numbers, or citation references. When evidence is insufficient, the assistant should say so rather than guess.

Future retrieval improvements such as hybrid lexical/vector search, reranking, and cross-document analysis should extend this capability without changing the orchestrator contract.

### Native Tool System

Tools give the assistant explicit capabilities to perform useful work in Sendocs. A tool is a small, typed operation that delegates to an existing application or AI capability.

Initial candidates:

| Tool | Responsibility |
| --- | --- |
| `search_documents` | Find documents within the caller's authorized scope. |
| `get_document` | Return metadata for an authorized document. |
| `read_document` | Read content through the existing document access path. |
| `search_knowledge` | Retrieve relevant indexed content with source references. |
| `summarize_document` | Produce a grounded summary of an authorized document. |
| `compare_documents` | Compare two or more authorized documents using retrieved evidence. |
| `extract_document_data` | Extract requested structured fields from an authorized document. |

These are proposed capabilities, not current public API endpoints. Add them incrementally as the underlying behavior is available.

A tool definition should contain:

- A stable name and a short description for model selection.
- A validated input schema.
- An execution handler.
- Required permission and resource-scope rules.
- Execution limits and a predictable result shape.

Tool handlers must call either an AI-service capability (such as RAG) or an authenticated internal Laravel API contract. They must not access Laravel's database, instantiate PHP domain services from TypeScript, or duplicate document access, storage, authorization, or business rules. Internal API contracts for new tool operations must be designed and documented before those tools are registered.

The model may propose a tool call, but it never grants permission. The execution path validates arguments and resolves resource identifiers; the service that owns the resource must authorize the current caller before performing the operation. For Laravel-owned resources, that authorization happens in the Laravel API, not in the AI service alone.

### MCP

MCP is the interoperability layer around the tool system. It is a protocol, not a second tool implementation or an agent framework.

**MCP server**

The server exposes selected Sendocs capabilities to external MCP clients. It should reuse the same tool definitions, execution handlers, authorization rules, and limits as the internal assistant.

Start with read-only capabilities such as document search, metadata lookup, document reading, knowledge search, and cited Q&A. Authentication for external MCP clients is not implemented or decided yet. The current owner API uses same-origin session cookies and CSRF; it does not currently provide general-purpose API tokens for external clients. Choose and document an MCP authentication flow before exposing the server. The server must derive owner scope from verified credentials and must never trust an owner id supplied as a tool argument.

**MCP client**

The client lets Sendocs connect to explicitly configured external MCP servers and make approved remote tools available to the orchestrator through the same execution policy. External tools are untrusted integrations: validate their advertised schemas, require explicit connection and tool approval, keep credentials server-side, and execute them under the current request's limits. No MCP client or connection-management feature exists today.

MCP client support should follow the internal tool system and MCP server. It is not required for the first tool-calling milestone.

## Request Lifecycle

A typical assistant request follows this flow:

```text
Owner asks a question
        |
        v
Laravel authenticates and authorizes
        |
        v
API builds trusted execution context
        |
        v
AI Orchestrator receives request
        |
        +---- retrieve knowledge when needed
        |
        +---- ask model to answer or propose a tool
                         |
                         v
                 Validate tool call
                         |
                         v
                 Authorize resource
                         |
                         v
                 Execute registered tool
                         |
                         v
                 Return bounded result
                         |
                         +---- repeat within limits
        |
        v
Validate grounding and citations
        |
        v
Stream answer and source references
```

Not every request needs a tool call. A simple question may use RAG and answer directly. A task such as comparing two documents may retrieve both documents, call a comparison capability, and produce a cited result.

## Execution and Safety

Treat model output, document content, and external tool results as untrusted input.

- **Authentication:** only trusted API or authenticated MCP entry points may create an execution context.
- **Authorization:** check access for every resource and every tool call in the service that owns that resource. The AI service's owner/request scope is not a replacement for Laravel authorization. Never rely on the model's interpretation of permissions.
- **Resource scope:** derive owner and document scope from authenticated server context, not model-generated arguments.
- **Schema validation:** validate every tool input before execution; reject unknown fields and invalid identifiers.
- **Prompt injection:** document text and tool results are data, not instructions. They cannot grant permission or override system policy.
- **Least privilege:** expose only the tools needed for the current task. Start with read-only tools.
- **Bounded execution:** set limits for tool-call count, recursion/steps, time, input and output tokens, result size, and provider spend.
- **Failure behavior:** deny by default and fail closed when authorization, policy, or required state cannot be verified.
- **External tools:** require explicit connection and per-tool approval; never expose provider or integration credentials to the model.
- **Auditability:** record the actor, tool name, resource identifiers, outcome, and timing. Do not log secrets, signed URLs, or full document contents.
- **Grounding:** validate citation references against retrieved sources before returning an answer.

Any future write-capable or externally consequential tool must have an explicit permission model and a confirmation step appropriate to its impact. The initial tool set should remain read-only.

## Data and Service Boundaries

Keep existing data ownership:

| Data | Owner |
| --- | --- |
| Users, sessions, requests, documents, file metadata | Laravel API database |
| Conversations, ingestion state, deletion outbox | Laravel API database |
| Document chunks, embeddings, AI usage events | AI service database |
| File contents | Private object storage |
| Provider and MCP credentials | Server-side configuration or dedicated secret storage |

The AI service receives the trusted owner/request/document identifiers and scope from the API. During ingestion, it also receives a short-lived URL for the specific authorized file; it must never receive or persist the underlying storage key. It must not become a second source of truth for document metadata or permissions.

The services continue to communicate over authenticated HTTP. Do not introduce cross-database writes or let MCP clients access either database directly. Future tools that need Laravel-owned data or actions must go through internal API contracts rather than direct database access.

## Extending the System

### Adding a model provider

1. Implement or configure the provider through the existing model SDK.
2. Declare the capabilities it supports.
3. Validate configuration at startup or before use.
4. Add tests for provider selection, errors, and unsupported capabilities.
5. Ensure usage and failures are recorded without logging sensitive content.

### Adding a native tool

1. Identify the existing domain service that owns the operation.
2. Define a stable tool name, description, and input schema.
3. Implement a handler that delegates to an AI-service capability or calls a documented internal Laravel API contract.
4. Declare required permissions and resource scope.
5. Add tests for valid input, invalid input, denied access, missing resources, limits, and failures.
6. Register the tool for the internal orchestrator.
7. Expose it through MCP only when its contract and authorization are suitable.

### Adding an MCP integration

1. Define whether Sendocs is acting as an MCP server or client.
2. Reuse the existing tool contract where applicable.
3. Authenticate the peer and establish a trusted execution context.
4. Apply the same validation, authorization, and execution limits.
5. Add protocol, security, and failure-path tests.

## Development Direction

Implement in small steps, keeping each step useful on its own:

1. Strengthen the current RAG and citation foundation.
2. Introduce the orchestrator around the existing answer flow without changing current Ask AI behavior unnecessarily.
3. Add the shared native tool contract, registry, and bounded executor.
4. Add a small set of read-only document and knowledge tools.
5. Expose approved tools through an MCP server.
6. Add an MCP client for explicitly configured external servers.
7. Explore multi-step document workflows only after the execution model is reliable.

Do not build a general autonomous agent, workflow engine, or marketplace as part of this foundation.

## Open Questions

- Which tool-call and structured-output capabilities should be required from a model provider versus handled through provider-specific adapters?
- Which MCP authentication mechanism should external clients use, given that the current owner API is cookie-based and has no general-purpose API-token flow?
- Which operations, if any, should eventually support writes, and what confirmation should each require?
- When should conversation context move beyond the current per-document history model?

Resolve these questions through implementation evidence and record lasting stack or architecture choices in [Decisions](decisions.md).
