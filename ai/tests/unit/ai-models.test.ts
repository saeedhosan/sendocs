import { cosineSimilarity, embed } from 'ai'
import { MockEmbeddingModelV4 } from 'ai/test'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

describe('AI models', () => {
  beforeEach(() => {
    vi.resetModules()
  })

  afterEach(() => {
    vi.unstubAllEnvs()
  })

  it('defaults to OpenAI with small models and no provider storage', async () => {
    vi.stubEnv('AI_PROVIDER', '')
    vi.stubEnv('AI_EMBEDDING_PROVIDER', '')
    vi.stubEnv('AI_EMBEDDING_MODEL', '')
    vi.stubEnv('AI_CHAT_MODEL', '')

    const { models } = await import('../../app/providers/ai.js')
    const { embedding, chat, embeddingOptions, chatOptions } = models()

    expect(embedding).toMatchObject({ provider: 'openai.embedding', modelId: 'text-embedding-3-small' })
    expect(chat).toMatchObject({ modelId: 'gpt-6-luna' })
    expect(embeddingOptions).toEqual({ openai: { dimensions: 1536 } })
    expect(chatOptions).toEqual({ openai: { store: false } })
  })

  it('embeds with one provider and chats with another', async () => {
    vi.stubEnv('AI_PROVIDER', 'anthropic')
    vi.stubEnv('AI_EMBEDDING_PROVIDER', 'gemini')
    vi.stubEnv('AI_EMBEDDING_MODEL', '')
    vi.stubEnv('AI_CHAT_MODEL', '')
    vi.stubEnv('AI_EMBEDDING_DIMS', '768')

    const { models } = await import('../../app/providers/ai.js')
    const { embedding, chat, embeddingOptions, chatOptions } = models()

    expect(chat).toMatchObject({ modelId: 'claude-haiku-5-5' })
    expect(embedding).toMatchObject({ modelId: 'gemini-embedding-001' })
    expect(embeddingOptions).toEqual({ google: { outputDimensionality: 768 } })
    expect(chatOptions).toEqual({})
  })

  it.each([
    ['xai', 'grok-4.7'],
    ['groq', 'openai/gpt-oss-20b'],
    ['deepseek', 'deepseek-flash'],
    ['opencode', 'qwen3.8-omni-flash'],
    ['openrouter', 'openai/gpt-6-luna'],
  ])('builds the %s chat model', async (provider, model) => {
    vi.stubEnv('AI_PROVIDER', provider)
    vi.stubEnv('AI_CHAT_MODEL', '')

    const { models } = await import('../../app/providers/ai.js')

    expect(models().chat).toMatchObject({ modelId: model })
  })

  it('keys OpenAI-compatible options by the provider name', async () => {
    vi.stubEnv('AI_EMBEDDING_PROVIDER', 'ollama')
    vi.stubEnv('AI_EMBEDDING_MODEL', '')
    vi.stubEnv('AI_EMBEDDING_DIMS', '768')

    const { models } = await import('../../app/providers/ai.js')

    expect(models().embedding).toMatchObject({ modelId: 'nomic-embed-text' })
    expect(models().embeddingOptions).toEqual({ ollama: { dimensions: 768 } })
  })

  it('rejects an embedding provider without embeddings', async () => {
    vi.stubEnv('AI_EMBEDDING_PROVIDER', 'anthropic')

    await expect(import('../../config/ai.js')).rejects.toThrow('AI_EMBEDDING_PROVIDER must be one of')
  })

  it('reads the model names from the env', async () => {
    vi.stubEnv('AI_PROVIDER', 'openai')
    vi.stubEnv('AI_EMBEDDING_MODEL', 'text-embedding-3-large')
    vi.stubEnv('AI_CHAT_MODEL', 'gpt-6')

    const { models } = await import('../../app/providers/ai.js')

    expect(models().embedding).toMatchObject({ modelId: 'text-embedding-3-large' })
    expect(models().chat).toMatchObject({ modelId: 'gpt-6' })
  })

  it('rejects an unknown provider', async () => {
    vi.stubEnv('AI_PROVIDER', 'acme')

    await expect(import('../../config/ai.js')).rejects.toThrow('AI_PROVIDER must be one of')
  })

  it('can swap in mock models', async () => {
    const { models, useModels } = await import('../../app/providers/ai.js')
    const embedding = new MockEmbeddingModelV4({ doEmbed: { embeddings: [[1, 0]], warnings: [] } })

    useModels({ ...models(), embedding })

    const result = await embed({ model: models().embedding, value: 'invoice total' })

    expect(cosineSimilarity(result.embedding, [1, 0])).toBe(1)

    useModels()
    expect(models().embedding).not.toBe(embedding)
  })
})
