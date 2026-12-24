# AI Architecture - Technical Design

Sendocs is evolving its document assistant into an AI-native document experience. Owners should be able to understand and work with their documents through grounded answers and explicit application capabilities, while the existing application remains the source of truth for identity, access, and business rules.

This document describes the current AI foundation and the intended architecture. Planned capabilities are not claims about what the application already implements.

References:
docs/ask-ai.md,
docs/design.md,
docs/development.md,
docs/decisions.md (TD-011)

## Scope

**In Scope**

- The current AI service and its boundary with the Laravel API.
- The target AI orchestration, retrieval, and native tool architecture.
- Model provider configuration and capability boundaries.
- MCP server and client responsibilities.
- Execution safety, data ownership, and incremental development.

**Out of Scope**

- The current Ask AI endpoints, ingestion schema, and detailed UI behavior; owned by [Ask AI](ask-ai.md).
- Authentication, sessions, CSRF, and application authorization; owned by the relevant API and access documents.
- Subscription plans and AI question quotas; owned by [Subscription](subscription.md).
- A general-purpose autonomous agent, workflow builder, or integration marketplace.
- New microservices for individual AI capabilities.

## Current Foundation

The current implementation is the Ask AI feature described in [Ask AI](ask-ai.md):

- Owners can ask questions about documents they have explicitly enabled for Ask AI.
- The Laravel API authenticates the owner, enforces CSRF on writes, checks document ownership and readiness, and applies question quotas and rate limits.
- The browser calls the Laravel API only. The API calls the internal TypeScript AI service over authenticated HTTP.
- The AI service extracts and chunks document content, creates embeddings, retrieves relevant chunks, and streams answers with citation references.
- Conversations, question counts, ingestion state, and the AI deletion outbox belong to the Laravel database.
- Document chunks, embeddings, deletion records, and AI usage events belong to the AI database.
- Document, request, and owner deletion is propagated to the AI service through the outbox.

The current assistant does not implement a general tool registry, multi-step tool execution, or MCP support. Citation checks validate citation references; they are not a claim-by-claim semantic proof of every statement.

See [Ask AI](ask-ai.md) for current endpoints, data models, ingestion lifecycle, provider configuration, retrieval behavior, and implementation details.

## Architecture

**Principles**

- Laravel owns authentication, authorization, document metadata, access decisions, and application business rules.
- The AI service owns AI-specific processing, including ingestion, embeddings, retrieval, model calls, and AI usage records.
- The services communicate only through authenticated HTTP contracts; neither service reads the other's database.
- The orchestrator and tool system should extend the existing AI service rather than introduce another deployable service.
- Model output may propose work, but it never grants permission.

**Target Design**

The following is a logical architecture, not a deployment diagram.

```text
Owner
  |
  v
Sendocs Application
  |
  v
Laravel API
  |  authentication, authorization, ownership,
  |  quotas, document lifecycle
  |
  | authenticated internal HTTP
  v
AI Service
  |
  v
AI Orchestrator
  |  context, model selection, coordination
  |
  +-------------------+-------------------+
  |                   |                   |
  v                   v                   v
RAG             Native Tool          MCP Client
retrieval       Registry / Executor  outbound connector
  |                   |                   |
  |                   +---------+---------+
  |                             |
  |                   approved tool handlers
  |                             |
  +-----------------------------+
                                |
                 +--------------+--------------+
                 |                             |
                 v                             v
          AI capabilities             Laravel internal API
                                      contracts (when needed)
                                                 |
                                                 v
                                      Existing domain services


External MCP Client <----> MCP Server adapter
                           |
                           v
                    Shared Tool Registry
                    and execution policy
```

The orchestrator, RAG capability, native tool registry, and execution coordinator are intended to live in the existing TypeScript AI service. The MCP server is a separate inbound adapter that exposes selected Sendocs tools to external clients. The MCP client is an outbound connector that makes approved tools from configured external servers available to the orchestrator. Both adapters reuse the shared tool contracts; neither owns document business logic.

When a tool needs Laravel-owned data or behavior, its handler must call an explicitly defined, authenticated internal API contract. TypeScript code must not import PHP classes, access the Laravel database, or duplicate Laravel business rules. These internal contracts are added only when a concrete tool requires them; they are not assumed to exist today.

### Application and API

The Laravel API remains responsible for:

- Authenticating the owner through the existing session-cookie flow and enforcing CSRF on writes.
- Authorizing access to requests and documents before AI work begins.
- Resolving the document identifiers and short-lived file URLs the AI service may use.
- Enforcing application-level question quotas and rate limits.
- Supplying trusted owner and resource scope to the AI service over the service-token-protected connection.
- Persisting conversations and question counts, relaying streamed events, and owning document lifecycle and deletion propagation.
- Validating and authorizing any future Laravel-owned tool operation through an explicit internal API contract.

The browser must not receive the internal AI service token, storage keys, or call internal AI endpoints directly.

### AI Orchestrator

The orchestrator coordinates an AI request. It should:

1. Receive a validated request and trusted execution context from the API.
2. Build conversation context from server-owned history and permitted resources.
3. Decide whether the request needs retrieval, native tools, approved external tools, or a combination.
4. Validate proposed tool calls and execute only registered, permitted tools.
5. Return a response with citations and a trace of completed tool calls.
6. Stop safely when evidence is insufficient, a policy denies an action, or an execution limit is reached.

The orchestrator coordinates work; it does not own documents, permissions, storage, or application data.

### Model Providers

Model access stays behind the existing provider integration.

- Keep provider configuration and credentials in the AI service.
- Request chat, structured output, and embeddings through explicit model capabilities.
- Do not assume every provider supports tool calling, vision, or embeddings.
- Keep embedding model and dimensions consistent for an indexed collection.
- Allow provider selection without changing document or tool business logic.
- Record provider, model, token usage, latency, and cost without logging document text, prompts, credentials, or signed URLs.

The current implementation uses the Vercel AI SDK and provider configuration described in [Ask AI](ask-ai.md). Extend that foundation rather than introducing a second model integration layer.

## Capabilities

### Knowledge and Retrieval

Retrieval-augmented generation (RAG) supplies evidence to the orchestrator. It is not a separate agent and does not decide which business actions are allowed.

The knowledge capability is responsible for:

- Extracting and indexing explicitly enabled documents.
- Retrieving chunks within the resource scope supplied by the API.
- Returning source metadata needed for citations.
- Applying retrieval limits and context budgets.
- Reporting when no sufficiently relevant evidence is available.

The current retrieval scope is one request. Laravel resolves the ready document ids for that request, and the AI service filters chunks by owner, request, and those document ids. It does not search across requests or an arbitrary owner-wide library. Broader scopes require matching API authorization and retrieval filters.

The AI database stores embeddings as PostgreSQL `REAL[]` values and ranks matching chunks by cosine similarity in the AI service, as recorded in [TD-011](decisions.md#td-011---ai-service-and-embedding-storage). This is not pgvector or database-native vector indexing.

Answers about document contents must be grounded in retrieved evidence. Citations must refer to sources returned by retrieval; the model must not invent document ids, page numbers, or citation references. When evidence is insufficient, the assistant should say so rather than guess.

Future improvements such as hybrid lexical/vector search, reranking, and cross-document analysis should extend this capability without changing the orchestrator contract.

### Native Tools

Tools give the assistant explicit capabilities to perform work in Sendocs. A tool is a small, typed operation that delegates to an existing application or AI capability.

Initial candidates:

| Tool | Responsibility |
| --- | --- |
| `search_documents` | Find documents within the caller's authorized scope. |
| `get_document` | Return metadata for an authorized document. |
| `read_document` | Read content through the existing document access path. |
| `search_knowledge` | Retrieve relevant indexed content with source references. |
| `summarize_document` | Produce a grounded summary of an authorized document. |
| `compare_documents` | Compare authorized documents using retrieved evidence. |
| `extract_document_data` | Extract requested structured fields from an authorized document. |

These are proposed capabilities, not current public API endpoints. Add them incrementally when the underlying behavior is available.

A tool definition contains:

- A stable name and description for model selection.
- A validated input schema.
- An execution handler.
- Required permission and resource-scope rules.
- Execution limits and a predictable result shape.

Tool handlers call either an AI-service capability, such as RAG, or an authenticated internal Laravel API contract. They must not access the Laravel database, instantiate PHP domain services from TypeScript, or duplicate document access, storage, authorization, or business rules. Design and document any required internal API contract before registering its tool.

The model may propose a tool call, but it never grants permission. The execution path validates arguments and resolves resource identifiers. The service that owns the resource must authorize the caller before performing the operation. For Laravel-owned resources, that authorization happens in the Laravel API.

### Model Context Protocol (MCP)

MCP is the interoperability layer around the tool system. It is a protocol, not a second tool implementation or an agent framework.

**MCP Server**

The server exposes selected Sendocs capabilities to external MCP clients. It reuses the same tool definitions, execution handlers, authorization rules, and limits as the internal assistant.

Start with read-only capabilities such as document search, metadata lookup, document reading, knowledge search, and cited Q&A. External MCP authentication is not implemented or decided. The current owner API uses same-origin session cookies and CSRF; it does not provide general-purpose API tokens for external clients. Choose and document an authentication flow before exposing the server. The server must derive owner scope from verified credentials and must never trust an owner id supplied as a tool argument.

**MCP Client**

The client connects Sendocs to explicitly configured external MCP servers and makes approved remote tools available to the orchestrator through the same execution policy. External tools are untrusted integrations: validate their advertised schemas, require explicit connection and tool approval, keep credentials server-side, and execute them under the current request's limits.

No MCP client or connection-management feature exists today. Client support should follow the internal tool system and MCP server; it is not required for the first tool-calling milestone.

## Request Lifecycle

A typical future assistant request follows this flow:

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

Not every request needs a tool call. A question may use RAG and answer directly. A task such as comparing documents may retrieve both documents, call a comparison capability, and produce a cited result.

## Data Design

Keep the existing data ownership:

| Data | Owner |
| --- | --- |
| Users, sessions, requests, documents, and file metadata | Laravel API database |
| Conversations, ingestion state, and deletion outbox | Laravel API database |
| Document chunks, embeddings, deletion records, and AI usage events | AI service database |
| File contents | Private object storage |
| Provider and MCP credentials | Server-side configuration or dedicated secret storage |

The AI service receives trusted owner, request, and document identifiers and scope from the API. During ingestion, it also receives a short-lived URL for the specific authorized file; it must never receive or persist the underlying storage key. It must not become a second source of truth for document metadata or permissions.

The services communicate over authenticated HTTP. Do not introduce cross-database writes or let MCP clients access either database directly. Future tools that need Laravel-owned data or actions must use internal API contracts.

## Security

Treat model output, document content, and external tool results as untrusted input.

- **Authentication** - only trusted API or authenticated MCP entry points may create an execution context.
- **Authorization** - check access for every resource and tool call in the service that owns that resource. AI-side owner/request scope does not replace Laravel authorization.
- **Resource scope** - derive owner and document scope from authenticated server context, not model-generated arguments.
- **Schema validation** - validate every tool input; reject unknown fields and invalid identifiers.
- **Prompt injection** - document content and tool results are data, not instructions. They cannot grant permission or override system policy.
- **Least privilege** - expose only tools needed for the current task; start with read-only tools.
- **Bounded execution** - limit tool-call count, steps, time, input and output tokens, result size, and provider spend.
- **Failure behavior** - deny by default and fail closed when authorization, policy, or required state cannot be verified.
- **External tools** - require explicit connection and per-tool approval; never expose integration credentials to the model.
- **Auditability** - record actor, tool name, resource identifiers, outcome, and timing. Do not log secrets, signed URLs, or full document contents.
- **Grounding** - validate citation references against retrieved sources before returning an answer.

Any future write-capable or externally consequential tool needs an explicit permission model and an appropriate confirmation step. The initial tool set should remain read-only.

## Development

Implement in small steps, keeping each step useful on its own:

1. Strengthen the current retrieval and citation foundation.
2. Introduce the orchestrator around the existing answer flow without unnecessarily changing current Ask AI behavior.
3. Add the shared native tool contract, registry, and bounded executor.
4. Add a small set of read-only document and knowledge tools.
5. Expose approved tools through an MCP server.
6. Add an MCP client for explicitly configured external servers.
7. Explore multi-step document workflows only after the execution model is reliable.

Do not build a general autonomous agent, workflow engine, or marketplace as part of this foundation.

## Open Questions

- Which tool-call and structured-output capabilities should be required from a provider versus handled through provider-specific adapters?
- Which MCP authentication mechanism should external clients use, given that the current owner API is cookie-based and has no general-purpose API-token flow?
- Which operations, if any, should eventually support writes, and what confirmation should each require?
- When should conversation context move beyond the current per-document history model?

Resolve these questions through implementation evidence and record lasting stack or architecture choices in [Decisions](decisions.md).
