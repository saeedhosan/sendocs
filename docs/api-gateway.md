# API Gateway - Technical Design

The Laravel API is the only public entry point. The web app calls `/api` on its own origin, and the API calls internal services, such as the AI service, on the private network. The browser never calls an internal service directly.

> References: docs/features/auth-and-access.md, docs/features/ai-assistant.md, docs/development.md, docs/decisions.md (TD-011)

## Scope

### In Scope

- How a browser request reaches an internal service.
- What the API checks before it calls an internal service.
- The contract every internal service follows.
- Streaming through the gateway.
- Errors, timeouts, and configuration.
- How to add a new internal service.

### Out of Scope

- Sessions, cookies, and CSRF covered by auth-and-access.md.
- AI-specific endpoints and payloads covered by ai-assistant.md.
- The nginx and Vite proxy setup covered by development.md and production.md.
- Third-party APIs the API calls directly, such as Stripe.
- A separate gateway product (Kong, Envoy); Laravel is the gateway.

## Request Path

```text
Browser (web)
  |  /api/...  (session cookie + CSRF, same origin)
nginx (prod) / Vite (dev)
  |
Laravel API (gateway)
  |  http://<service>:<port>/v1/...  (Bearer service token, internal network)
Internal Service (ai, ...)
```

**Rules:**

- The proxy forwards only `/api` and `/health` to the API; no proxy rule points at an internal service.
- Internal services publish no port outside the Docker network.
- Only the API holds service URLs and tokens.

## Gateway Responsibilities

- **Authenticate** - session and CSRF, as in auth-and-access.md.
- **Authorize** - the caller owns the resource, else 404.
- **Limit** - plan quotas and rate limits run before any internal call.
- **Scope** - the API sends the owner id from the session; ids in the browser body are never trusted.
- **Sign** - adds the service token to every internal call.
- **Map** - turns internal ids into owner-facing fields; internal ids and keys never reach the browser.
- **Translate errors** - internal failures become the standard error envelope.
- **Time out** - caps connect and total time per call.

## Internal Service Contract

Every internal service:

- Listens only on the internal Docker network.
- Requires `Authorization: Bearer <SERVICE_TOKEN>` on every route except `GET /health`.
- Versions its routes under `/v1`.
- Returns JSON errors as `{ "error": { "code", "message" } }`.
- Trusts the API's scope ids and filters every read by them.
- Never receives storage keys or credentials; files arrive as short-lived signed URLs.
- Logs no request bodies, file text, or signed URLs.

## Streaming

- Internal services stream with Server-Sent Events; the API relays each event as it arrives.
- Streamed routes send `X-Accel-Buffering: no` and `Cache-Control: no-cache`, which overrides nginx buffering for that response only.
- Errors before the first byte use the normal envelope and status; after it, one `error` event, then close.
- When the browser disconnects, the API closes the upstream stream.

## Configuration

| Key               | Where        | Purpose                                       |
| ----------------- | ------------ | --------------------------------------------- |
| `<SERVICE>_URL`   | api          | Internal base URL, such as `http://ai:3001`.  |
| `<SERVICE>_TOKEN` | api, service | Shared bearer token, random, per environment. |
| Provider keys     | service      | Only in the service that uses them.           |

- None of these keys are prefixed `VITE_`, so none reach the web bundle.
- A missing URL or token fails the API at boot for the routes that need it.

## Core Components

**InternalServiceClient** - Base HTTP client for internal services.

- `get(string $path): array`
- `post(string $path, array $body): array`
- `stream(string $path, array $body): Generator` - yields parsed SSE events
- Adds the token, applies timeouts, and maps failures to `ApiException`.

**AiServiceClient** - The AI service client, built on `InternalServiceClient`; see ai-assistant.md.

## Security

- **No direct access** - no public port or proxy route for any internal service.
- **Token as a second wall** - if the network boundary fails, calls still need the token.
- **Token rotation** - changing the token in `.env` and restarting both sides rotates it.
- **Least data** - the API sends only the ids and fields the call needs.
- **Least privilege** - each service gets its own database role, limited to its tables.

## Error Handling

| Status | Code                    | Cause                                          |
| ------ | ----------------------- | ---------------------------------------------- |
| `503`  | `<service>_unavailable` | Service down, timed out, or refused the token. |
| `500`  | `internal_error`        | Unexpected response, with a correlation id.    |

- Internal error codes and messages are not passed to the browser as they are.
- Feature docs list their own 4xx codes; this table covers only gateway failures.

## Testing

- Every internal call is faked in Pest; no feature test needs a running service.
- A request with no session, wrong owner, or used-up quota never reaches the client fake.
- A service timeout or refused token returns `503` in the envelope.
- The service token never appears in a response or log.
- The web bundle contains no internal URL or token.
- In compose, the internal service is unreachable from the host.

## Adding a Service

- **Service** - Top-level folder with its own Dockerfile, CLAUDE.md, tests, and CI job.
- **Compose** - Internal service with no published port and a health check.
- **Config** - `<SERVICE>_URL` and `<SERVICE>_TOKEN` in `.env.example`.
- **Client** - A client class built on `InternalServiceClient`.
- **Docs** - A feature doc for its endpoints, a TD entry in decisions.md, and a line in the repo map.

## Open Questions

**Service-to-Service Auth**

- Open: keep shared tokens, or move to signed short-lived tokens?
- Option: Shared token per service.
- Option: Signed JWTs from the API.

**Circuit Breaking**

- Open: stop calling a failing service for a short time?
- Option: Timeouts only.
- Option: Add a circuit breaker per service.
