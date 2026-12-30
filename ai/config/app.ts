import { env } from '../app/support/env.js'

export default {
  /*
  |--------------------------------------------------------------------------
  | Application Name
  |--------------------------------------------------------------------------
  |
  | The name of the application, shared with the other services through the
  | root ".env" file. It is used where a name needs to be shown, such as logs.
  |
  */

  name: env('APP_NAME', 'Sendocs'),

  /*
  |--------------------------------------------------------------------------
  | Application Environment
  |--------------------------------------------------------------------------
  |
  | The environment the services are running in, such as "local" or
  | "production". It comes from the shared root ".env" file, so every
  | service agrees on it.
  |
  */

  env: env('APP_ENV', 'production'),

  /*
  |--------------------------------------------------------------------------
  | Application Debug Mode
  |--------------------------------------------------------------------------
  |
  | When debug mode is on, errors carry more detail in responses and logs.
  | Keep it off in production so nothing internal reaches the caller.
  |
  */

  debug: env('APP_DEBUG', false),

  /*
  |--------------------------------------------------------------------------
  | Server Host and Port
  |--------------------------------------------------------------------------
  |
  | The address the AI service listens on. These keys belong to this service
  | only. The service stays internal: compose publishes no port for it.
  |
  */

  host: env('AI_HOST', '0.0.0.0'),

  port: env('AI_PORT', 3001),

  /*
  |--------------------------------------------------------------------------
  | Service Token
  |--------------------------------------------------------------------------
  |
  | The shared secret the API sends as a Bearer token on every call. Every
  | route except GET /health requires it; with no token set, every call is
  | refused.
  |
  */

  serviceToken: env('AI_SERVICE_TOKEN', ''),

  /*
  |--------------------------------------------------------------------------
  | Largest Ingested File
  |--------------------------------------------------------------------------
  |
  | The API sends each file in the body of POST /v1/ingest. A body above
  | this many bytes is refused with 413 before it is read. It is the
  | largest plan's file-size limit (subscription.md); the plan limit of
  | each owner is checked again against the "maxBytes" the API sends.
  |
  */

  ingestMaxBytes: env('AI_INGEST_MAX_BYTES', 50 * 1024 * 1024),

  /*
  |--------------------------------------------------------------------------
  | Document Tools
  |--------------------------------------------------------------------------
  |
  | Whether models may use the read-only document tools (ai.md), and the
  | API address that runs them. The flag is shared with the API, which
  | refuses every tool call while it is off; here it also keeps the tools
  | from being offered to a model. A call ends after "timeout" seconds.
  |
  */

  tools: {
    documents: env('AI_DOCUMENT_TOOLS', false),
    apiUrl: env('AI_TOOLS_API_URL', 'http://api:8000'),
    timeout: 10,
  },
}
