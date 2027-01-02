import { env } from '../app/support/env.js'

const providerNames = [
  'openai',
  'gemini',
  'anthropic',
  'xai',
  'groq',
  'deepseek',
  'ollama',
  'opencode',
  'openrouter',
] as const

const embeddingProviderNames = ['openai', 'gemini', 'ollama', 'opencode', 'openrouter'] as const

export type ProviderName = (typeof providerNames)[number]

function oneOf<T extends string>(key: string, value: string, names: readonly T[]): T {
  if (!names.includes(value as T)) {
    throw new Error(`${key} must be one of ${names.join(', ')}, got "${value}"`)
  }

  return value as T
}

function atLeast(key: string, value: number, min: number, integer = false): number {
  if (value < min || (integer && !Number.isInteger(value))) {
    throw new Error(`${key} must be ${integer ? 'a whole number' : 'a number'} of at least ${String(min)}, got "${String(value)}"`)
  }

  return value
}

function between(key: string, value: number, min: number, max: number): number {
  if (value < min || value > max) {
    throw new Error(`${key} must be between ${String(min)} and ${String(max)}, got "${String(value)}"`)
  }

  return value
}

const retrievalModes = ['hybrid', 'vector'] as const

export default {
  /*
  |--------------------------------------------------------------------------
  | Default AI Providers
  |--------------------------------------------------------------------------
  |
  | "default" writes the answers and can be any provider below.
  | "defaultForEmbeddings" embeds the files and questions; it must offer
  | embeddings, which Anthropic, xAI, Groq, and DeepSeek do not. Only the
  | embeddings must come from one model, so a cheaper chat model is fine.
  | Changing the embedding provider, model, or dimensions starts an index
  | migration: the current index keeps serving search while the API
  | re-embeds every file into the new one, then switches over (docs/ai.md).
  |
  */

  default: oneOf('AI_PROVIDER', env('AI_PROVIDER', 'openai'), providerNames),

  defaultForEmbeddings: oneOf(
    'AI_EMBEDDING_PROVIDER',
    env('AI_EMBEDDING_PROVIDER', 'openai'),
    embeddingProviderNames,
  ),

  /*
  |--------------------------------------------------------------------------
  | AI Providers
  |--------------------------------------------------------------------------
  |
  | Each provider has its own driver, API key, and URL, and small default
  | models. AI_CHAT_MODEL overrides the chat model of the default provider
  | and AI_EMBEDDING_MODEL the model of the embedding provider.
  |
  | The "openai-compatible" driver speaks the OpenAI chat and embeddings
  | API to another host. OpenAI's "store" keeps responses on OpenAI's side;
  | it is off, because answers are built from client files.
  |
  */

  providers: {
    openai: {
      driver: 'openai',
      key: env('OPENAI_API_KEY', ''),
      url: env('OPENAI_URL', 'https://api.openai.com/v1'),
      store: env('OPENAI_STORE', false),
      models: {
        chat: env('AI_CHAT_MODEL', 'gpt-6-luna'),
        embedding: env('AI_EMBEDDING_MODEL', 'text-embedding-3-small'),
      },
    },

    gemini: {
      driver: 'gemini',
      key: env('GEMINI_API_KEY', ''),
      url: env('GEMINI_URL', 'https://generativelanguage.googleapis.com/v1beta'),
      models: {
        chat: env('AI_CHAT_MODEL', 'gemini-3.5-flash-lite'),
        embedding: env('AI_EMBEDDING_MODEL', 'gemini-embedding-001'),
      },
    },

    anthropic: {
      driver: 'anthropic',
      key: env('ANTHROPIC_API_KEY', ''),
      url: env('ANTHROPIC_URL', 'https://api.anthropic.com/v1'),
      models: {
        chat: env('AI_CHAT_MODEL', 'claude-haiku-5-5'),
      },
    },

    xai: {
      driver: 'xai',
      key: env('XAI_API_KEY', ''),
      url: env('XAI_URL', 'https://api.x.ai/v1'),
      models: {
        chat: env('AI_CHAT_MODEL', 'grok-4.7'),
      },
    },

    groq: {
      driver: 'groq',
      key: env('GROQ_API_KEY', ''),
      url: env('GROQ_URL', 'https://api.groq.com/openai/v1'),
      models: {
        chat: env('AI_CHAT_MODEL', 'openai/gpt-oss-20b'),
      },
    },

    deepseek: {
      driver: 'deepseek',
      key: env('DEEPSEEK_API_KEY', ''),
      url: env('DEEPSEEK_URL', 'https://api.deepseek.com'),
      models: {
        chat: env('AI_CHAT_MODEL', 'deepseek-flash'),
      },
    },

    ollama: {
      driver: 'openai-compatible',
      key: env('OLLAMA_API_KEY', ''),
      url: env('OLLAMA_URL', 'http://localhost:11434/v1'),
      models: {
        chat: env('AI_CHAT_MODEL', 'llama3.2'),
        embedding: env('AI_EMBEDDING_MODEL', 'nomic-embed-text'),
      },
    },

    opencode: {
      driver: 'openai-compatible',
      key: env('OPENCODE_API_KEY', ''),
      url: env('OPENCODE_URL', 'https://opencode.ai/inference/openai/v1'),
      models: {
        chat: env('AI_CHAT_MODEL', 'qwen3.8-omni-flash'),
        embedding: env('AI_EMBEDDING_MODEL', 'qwen3-embedding-8b'),
      },
    },

    openrouter: {
      driver: 'openai-compatible',
      key: env('OPENROUTER_API_KEY', ''),
      url: env('OPENROUTER_URL', 'https://openrouter.ai/api/v1'),
      models: {
        chat: env('AI_CHAT_MODEL', 'openai/gpt-6-luna'),
        embedding: env('AI_EMBEDDING_MODEL', 'openai/text-embedding-3-small'),
      },
    },
  },

  /*
  |--------------------------------------------------------------------------
  | Embedding Dimensions
  |--------------------------------------------------------------------------
  |
  | The vector length requested from the embedding model. Every stored
  | vector must have this length, so it must match the model. OpenAI and
  | Gemini models can shorten to 1536; a fixed-size model, such as
  | Ollama's nomic-embed-text (768), needs this set to its size.
  |
  */

  embeddingDims: env('AI_EMBEDDING_DIMS', 1536),

  /*
  |--------------------------------------------------------------------------
  | Chunking
  |--------------------------------------------------------------------------
  |
  | Files are split into chunks of about this many tokens, each repeating
  | the end of the one before, so an answer found across a boundary is
  | still in one chunk. Tokens are estimated by app/support/tokens.ts.
  |
  | "version" names how text is extracted and chunked. Bump it whenever
  | that output changes, such as a new size or parser, so the files are
  | migrated to a new index instead of mixing old and new chunks.
  |
  */

  chunks: {
    size: 800,
    overlap: 100,
    version: 1,
  },

  /*
  |--------------------------------------------------------------------------
  | Document Text
  |--------------------------------------------------------------------------
  |
  | Most chunks one POST /v1/documents/text call returns, about 8,000
  | tokens. A longer file is read in several calls.
  |
  */

  text: {
    chunks: 10,
  },

  /*
  |--------------------------------------------------------------------------
  | Scans and Photos
  |--------------------------------------------------------------------------
  |
  | A PDF without text and a photo are read by the chat model of the
  | default provider, which must accept files. These limits bound the cost
  | and time of one file; a file over them is unsupported. 14 MB stays
  | under a 20 MB provider request once the file is base64-encoded. The timeout is in
  | seconds and must stay below the API's ingest timeout.
  |
  */

  scans: {
    maxPages: 20,
    maxBytes: 14 * 1024 * 1024,
    maxOutputTokens: 16_000,
    timeout: 90,
  },

  /*
  |--------------------------------------------------------------------------
  | Ingest Lease
  |--------------------------------------------------------------------------
  |
  | Seconds one ingest keeps other calls for the same document out. It is
  | renewed once the file is read and must stay above the API's ingest
  | timeout; a crashed ingest is retried after it runs out.
  |
  */

  ingest: {
    lease: 300,
  },

  /*
  |--------------------------------------------------------------------------
  | Retrieval
  |--------------------------------------------------------------------------
  |
  | A question is answered from the best "limit" chunks of one request.
  | "hybrid" mode merges two searches by reciprocal-rank fusion: vector
  | similarity, and PostgreSQL full-text search, which finds exact words
  | such as invoice numbers, dates, names, and amounts. "vector" uses
  | similarity alone, as before. Each search keeps its best "candidates";
  | a chunk then scores weight / (rrfK + rank) in each search it is in.
  |
  | The floors apply only when several files are searched; a question about
  | one file always reaches the chat model. A vector hit must reach
  | "minSimilarity" and a full-text hit must hold "minLexicalMatch" of the
  | question's words (0 to 1), unless it holds one of the question's exact
  | values, such as INV-105; those hits rank first. When neither search
  | keeps a hit, the answer is "not found" without calling the chat model.
  | Scores differ by embedding model, so tune AI_MIN_SIMILARITY against
  | real questions to balance relevance and recall.
  |
  */

  retrieval: {
    limit: 8,
    minSimilarity: env('AI_MIN_SIMILARITY', 0.55),
    mode: oneOf('AI_RETRIEVAL_MODE', env('AI_RETRIEVAL_MODE', 'hybrid'), retrievalModes),
    candidates: atLeast('AI_RETRIEVAL_CANDIDATES', env('AI_RETRIEVAL_CANDIDATES', 20), 1, true),
    vectorWeight: atLeast('AI_RETRIEVAL_VECTOR_WEIGHT', env('AI_RETRIEVAL_VECTOR_WEIGHT', 1), 0),
    lexicalWeight: atLeast('AI_RETRIEVAL_LEXICAL_WEIGHT', env('AI_RETRIEVAL_LEXICAL_WEIGHT', 1), 0),
    rrfK: atLeast('AI_RETRIEVAL_RRF_K', env('AI_RETRIEVAL_RRF_K', 60), 0),
    minLexicalMatch: between('AI_MIN_LEXICAL_MATCH', env('AI_MIN_LEXICAL_MATCH', 0.5), 0, 1),
  },

  /*
  |--------------------------------------------------------------------------
  | Answering
  |--------------------------------------------------------------------------
  |
  | The longest answer the chat model may write, in output tokens. It also
  | bounds the cost of one question. When a reply has to be withdrawn, a
  | second call of at most "maxGuidanceTokens" says what to ask instead.
  |
  */

  answer: {
    maxOutputTokens: 800,
    maxGuidanceTokens: 200,
  },

  /*
  |--------------------------------------------------------------------------
  | Conversation
  |--------------------------------------------------------------------------
  |
  | A question about one file comes with the earlier questions and answers.
  | "maxTokens" bounds how much of them the chat model reads, newest first,
  | and so the cost of a long chat. "searchQuestions" is how many of the
  | latest earlier questions also guide the search for excerpts.
  |
  */

  conversation: {
    maxTokens: 6000,
    searchQuestions: 2,
  },

  /*
  |--------------------------------------------------------------------------
  | Daily Budgets
  |--------------------------------------------------------------------------
  |
  | US dollars per UTC day, for each owner and for all owners together. Once
  | today's recorded cost reaches one, new questions and files are refused.
  |
  */

  budgets: {
    ownerDaily: 1,
    daily: 10,
  },

  observability: {
    // US dollars per million tokens. A model without a price is refused.
    prices: {
      'openai/gpt-6-luna': { inputPerMillion: 0.1, outputPerMillion: 0.5 },
      'openai/text-embedding-3-small': { inputPerMillion: 0.02, outputPerMillion: 0 },
      'gemini/gemini-3.5-flash-lite': { inputPerMillion: 0.3, outputPerMillion: 2.5 },
      'gemini/gemini-embedding-001': { inputPerMillion: 0.15, outputPerMillion: 0 },
      'anthropic/claude-haiku-5-5': { inputPerMillion: 0.1, outputPerMillion: 0.5 },
      'xai/grok-4.7': { inputPerMillion: 2, outputPerMillion: 6 },
      'groq/openai/gpt-oss-20b': { inputPerMillion: 0.17, outputPerMillion: 0.36 },
      'deepseek/deepseek-flash': { inputPerMillion: 0.3, outputPerMillion: 1.2 },
      'ollama/llama3.2': { inputPerMillion: 0, outputPerMillion: 0 },
      'ollama/nomic-embed-text': { inputPerMillion: 0, outputPerMillion: 0 },
      'opencode/qwen3.8-omni-flash': { inputPerMillion: 0.15, outputPerMillion: 0.47 },
      'openrouter/openai/gpt-6-luna': { inputPerMillion: 0.1, outputPerMillion: 0.5 },
      'openrouter/openai/text-embedding-3-small': { inputPerMillion: 0.02, outputPerMillion: 0 },
      ...JSON.parse(env('AI_MODEL_PRICES', '{}')),
    } as Record<string, { inputPerMillion: number; outputPerMillion: number }>,
    alerts: {
      failureRate: env('AI_ALERT_FAILURE_RATE_PERCENT', 0),
      firstTokenP95: env('AI_ALERT_P95_FIRST_TOKEN_MS', 0),
      dailyCost: env('AI_ALERT_DAILY_COST_MICROS', 0),
    },
  },
}
