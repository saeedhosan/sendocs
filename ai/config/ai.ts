import { env } from '../app/support/env.js'

export type ProviderName = 'openai' | 'gemini'

function providerName(name: string): ProviderName {
  if (name !== 'openai' && name !== 'gemini') {
    throw new Error(`AI_PROVIDER must be openai or gemini, got "${name}"`)
  }

  return name
}

export default {
  /*
  |--------------------------------------------------------------------------
  | Default AI Provider
  |--------------------------------------------------------------------------
  |
  | The provider below that makes the embeddings and the answers. Changing
  | it needs no other code change, but chunks made by another embedding
  | model are re-embedded before they are searched again.
  |
  */

  default: providerName(env('AI_PROVIDER', 'openai')),

  /*
  |--------------------------------------------------------------------------
  | AI Providers
  |--------------------------------------------------------------------------
  |
  | Each provider has its own driver, API key, and URL. The models default
  | to a small embedding and chat model for that provider; set
  | AI_EMBEDDING_MODEL and AI_CHAT_MODEL to use others.
  |
  | OpenAI's "store" keeps responses on OpenAI's side. It is off, because
  | answers are built from client files.
  |
  */

  providers: {
    openai: {
      driver: 'openai',
      key: env('OPENAI_API_KEY', ''),
      url: env('OPENAI_URL', 'https://api.openai.com/v1'),
      store: env('OPENAI_STORE', false),
      models: {
        embedding: env('AI_EMBEDDING_MODEL', 'text-embedding-3-small'),
        chat: env('AI_CHAT_MODEL', 'gpt-6-luna'),
      },
    },

    gemini: {
      driver: 'gemini',
      key: env('GEMINI_API_KEY', ''),
      url: env('GEMINI_URL', 'https://generativelanguage.googleapis.com/v1beta'),
      models: {
        embedding: env('AI_EMBEDDING_MODEL', 'gemini-embedding-001'),
        chat: env('AI_CHAT_MODEL', 'gemini-3.5-flash-lite'),
      },
    },
  },

  /*
  |--------------------------------------------------------------------------
  | Embedding Dimensions
  |--------------------------------------------------------------------------
  |
  | The vector length requested from the embedding model. Every stored
  | vector must have this length, so it must match the model; both default
  | models support 1536.
  |
  */

  embeddingDims: env('AI_EMBEDDING_DIMS', 1536),
}
