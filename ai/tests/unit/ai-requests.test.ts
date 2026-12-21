import { embed, generateText } from 'ai'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

interface Captured {
  url: string
  headers: Headers
  body: Record<string, unknown>
}

/**
 * Replace fetch with a fake provider API that records each request and
 * answers with the given JSON, so no test reaches a real provider.
 */
function fakeFetch(response: unknown): Captured[] {
  const requests: Captured[] = []

  vi.stubGlobal('fetch', (input: string | URL | Request, init?: RequestInit) => {
    const url = input instanceof Request ? input.url : String(input)
    const body = typeof init?.body === 'string' ? (JSON.parse(init.body) as Record<string, unknown>) : {}

    requests.push({ url, headers: new Headers(init?.headers), body })

    return Promise.resolve(Response.json(response))
  })

  return requests
}

const openAiEmbedding = { data: [{ embedding: [0.1, 0.2] }], usage: { prompt_tokens: 3 } }

describe('AI provider requests', () => {
  beforeEach(() => {
    vi.resetModules()
    vi.stubEnv('AI_PROVIDER', '')
    vi.stubEnv('AI_EMBEDDING_PROVIDER', '')
    vi.stubEnv('AI_CHAT_MODEL', '')
    vi.stubEnv('AI_EMBEDDING_MODEL', '')
    vi.stubEnv('AI_EMBEDDING_DIMS', '')
  })

  afterEach(() => {
    vi.unstubAllEnvs()
    vi.unstubAllGlobals()
  })

  it('sends OpenAI embeddings to the configured URL with the key and dimensions', async () => {
    vi.stubEnv('OPENAI_API_KEY', 'sk-test')
    vi.stubEnv('OPENAI_URL', 'https://openai.test/v1')
    const requests = fakeFetch(openAiEmbedding)

    const { models } = await import('../../app/providers/ai.js')
    const { embedding, embeddingOptions } = models()
    const result = await embed({ model: embedding, value: 'invoice', providerOptions: embeddingOptions })

    expect(result.embedding).toEqual([0.1, 0.2])
    expect(requests).toHaveLength(1)
    expect(requests[0]?.url).toBe('https://openai.test/v1/embeddings')
    expect(requests[0]?.headers.get('authorization')).toBe('Bearer sk-test')
    expect(requests[0]?.body).toMatchObject({ model: 'text-embedding-3-small', dimensions: 1536 })
  })

  it('sends Gemini embeddings with its key header and output dimensionality', async () => {
    vi.stubEnv('AI_EMBEDDING_PROVIDER', 'gemini')
    vi.stubEnv('GEMINI_API_KEY', 'gm-test')
    vi.stubEnv('AI_EMBEDDING_DIMS', '768')
    const requests = fakeFetch({ embedding: { values: [0.3, 0.4] } })

    const { models } = await import('../../app/providers/ai.js')
    const { embedding, embeddingOptions } = models()
    const result = await embed({ model: embedding, value: 'invoice', providerOptions: embeddingOptions })

    expect(result.embedding).toEqual([0.3, 0.4])
    expect(requests[0]?.url).toContain('generativelanguage.googleapis.com/v1beta/models/gemini-embedding-001')
    expect(requests[0]?.headers.get('x-goog-api-key')).toBe('gm-test')
    expect(requests[0]?.body).toMatchObject({ outputDimensionality: 768 })
  })

  it('sends OpenAI-compatible embeddings to the provider URL with its dimensions', async () => {
    vi.stubEnv('AI_EMBEDDING_PROVIDER', 'ollama')
    vi.stubEnv('OLLAMA_URL', 'http://ollama.test/v1')
    vi.stubEnv('AI_EMBEDDING_DIMS', '768')
    const requests = fakeFetch(openAiEmbedding)

    const { models } = await import('../../app/providers/ai.js')
    const { embedding, embeddingOptions } = models()
    await embed({ model: embedding, value: 'invoice', providerOptions: embeddingOptions })

    expect(requests[0]?.url).toBe('http://ollama.test/v1/embeddings')
    expect(requests[0]?.body).toMatchObject({ model: 'nomic-embed-text', dimensions: 768 })
  })

  it('asks OpenAI not to store chat responses', async () => {
    vi.stubEnv('OPENAI_API_KEY', 'sk-test')
    const requests = fakeFetch({
      id: 'resp_1',
      created_at: 0,
      model: 'gpt-6-luna',
      output: [
        {
          type: 'message',
          id: 'msg_1',
          role: 'assistant',
          content: [{ type: 'output_text', text: 'Hello', annotations: [] }],
        },
      ],
      usage: { input_tokens: 1, output_tokens: 1 },
    })

    const { models } = await import('../../app/providers/ai.js')
    const { chat, chatOptions } = models()
    const result = await generateText({ model: chat, prompt: 'Hi', providerOptions: chatOptions })

    expect(result.text).toBe('Hello')
    expect(requests[0]?.body).toMatchObject({ model: 'gpt-6-luna', store: false })
  })

  it('sends Anthropic chat to its API with its key header', async () => {
    vi.stubEnv('AI_PROVIDER', 'anthropic')
    vi.stubEnv('ANTHROPIC_API_KEY', 'ant-test')
    const requests = fakeFetch({
      id: 'msg_1',
      type: 'message',
      role: 'assistant',
      model: 'claude-haiku-5-5',
      content: [{ type: 'text', text: 'Hello' }],
      stop_reason: 'end_turn',
      usage: { input_tokens: 1, output_tokens: 1 },
    })

    const { models } = await import('../../app/providers/ai.js')
    const { chat, chatOptions } = models()
    const result = await generateText({ model: chat, prompt: 'Hi', providerOptions: chatOptions })

    expect(result.text).toBe('Hello')
    expect(requests[0]?.url).toBe('https://api.anthropic.com/v1/messages')
    expect(requests[0]?.headers.get('x-api-key')).toBe('ant-test')
    expect(requests[0]?.body).toMatchObject({ model: 'claude-haiku-5-5' })
  })

  it('builds the models once per process', async () => {
    const { models } = await import('../../app/providers/ai.js')

    expect(models()).toBe(models())
  })

  it('rejects an embedding length that is not a number', async () => {
    vi.stubEnv('AI_EMBEDDING_DIMS', 'large')

    await expect(import('../../config/ai.js')).rejects.toThrow('AI_EMBEDDING_DIMS must be a number')
  })

  it('lets OPENAI_STORE turn storage on', async () => {
    vi.stubEnv('OPENAI_STORE', 'true')

    const { models } = await import('../../app/providers/ai.js')

    expect(models().chatOptions).toEqual({ openai: { store: true } })
  })
})
