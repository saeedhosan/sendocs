# AI - Architecture

Sendocs is evolving its document assistant into an AI-native document experience. The goal is to let an owner understand and work with documents through AI, while keeping the existing application and domain services as the source of truth.

The AI architecture is built around one **AI Orchestrator**. It coordinates model calls, knowledge retrieval, and tool execution. RAG, native tools, and MCP are capabilities the orchestrator can use; they are not separate sources of business logic.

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

The current implementation is a document-scoped Ask AI feature:

- The owner explicitly enables AI for an uploaded document.
- The Laravel API checks the owner session, CSRF, ownership, readiness, quota, and rate limits.
- The API calls the internal TypeScript AI service; the browser never calls that service directly.
- The AI service extracts and chunks content, creates embeddings, retrieves relevant chunks, and streams cited answers.
- Conversations and ingestion state are owned by the API database. Chunks and AI usage events are owned by the AI database.
- Document, request, and owner deletion is propagated to the AI service through the deletion outbox.

See [Ask AI](ask-ai.md) for the current endpoints, data model, ingestion lifecycle, provider configuration, retrieval behavior, and security details.

## Target Architecture

The application remains the entry point and owns authentication, authorization, document access, and business rules. The AI Orchestrator coordinates the AI work and delegates to capabilities.

```text
Sendocs Application
  Documents · Knowledge · Assistant
                |
                v
          AI Orchestrator
     Context · Planning · Tool selection
                |
        +-------+-------+
        |       |       |
        v       v       v
       RAG    Tools    MCP
     Retrieve Native  External
     knowledge actions connectivity
        |       |       |
        +-------+-------+
                |
                v
       Existing domain services
    Documents · Storage · Permissions
                |
                v
             Database
```

The diagram describes logical responsibilities, not a requirement to deploy each box as a separate service. Initially, the orchestrator and its capabilities should live in the existing TypeScript AI service where practical. MCP protocol adapters may be separate entry points, but should reuse the same execution contracts.

### Application and API

The Laravel API remains responsible for:

- Authenticating the owner and enforcing CSRF on cookie-authenticated requests.
- Authorizing access to requests and documents before AI work begins.
- Resolving the exact documents the current owner may use.
- Enforcing application-level quotas and rate limits.
- Supplying trusted owner and resource scope to the AI service.
- Persisting conversations and relaying streamed events.
- Owning document lifecycle and deletion propagation.

The browser must not receive the internal AI service token or call internal AI endpoints directly.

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

The current implementation is document-scoped. Broader search across requests or other resource groups must be added deliberately, with matching API authorization and retrieval filters.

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

Tool handlers must call existing domain services or the knowledge capability. They must not duplicate document access, storage, authorization, or business rules.

The model may propose a tool call, but it never grants permission. The server validates arguments, resolves resources, authorizes the current caller, and only then executes the handler.

### MCP

MCP is the interoperability layer around the tool system. It is a protocol, not a second tool implementation or an agent framework.

**MCP server**

The server exposes selected Sendocs capabilities to external MCP clients. It should reuse the same tool definitions, execution handlers, authorization rules, and limits as the internal assistant.

Start with read-only capabilities such as document search, metadata lookup, document reading, knowledge search, and cited Q&A. The server must authenticate the connecting client and derive the owner scope from verified credentials; it must never trust an owner id supplied as a tool argument.

**MCP client**

The client lets Sendocs connect to external MCP servers and make their approved tools available to the orchestrator. External tools are untrusted integrations: discover and validate their schemas, require explicit connection and tool approval, and execute them under the current request's limits.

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
- **Authorization:** check access for every resource and every tool call. Never rely on the model's interpretation of permissions.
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

The AI service receives only the identifiers and scope needed for an operation. It must not become a second source of truth for document metadata or permissions.

The services continue to communicate over authenticated HTTP. Do not introduce cross-database writes or let MCP clients access either database directly.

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
3. Implement a handler that delegates to that service.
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

- Should the first orchestrator implementation live entirely in the existing AI service, or should any coordination remain in Laravel?
- Which tool-call and structured-output capabilities should be required from a model provider versus handled through provider-specific adapters?
- What authentication mechanism should MCP clients use for local development and remote deployments?
- Which operations, if any, should eventually support writes, and what confirmation should each require?
- When should conversation context move beyond the current per-document history model?

Resolve these questions through implementation evidence and record lasting stack or architecture choices in [Decisions](decisions.md).
