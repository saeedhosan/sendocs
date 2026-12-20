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
    vi.stubEnv('AI_EMBEDDING_MODEL', '')
    vi.stubEnv('AI_CHAT_MODEL', '')

    const { models } = await import('../../app/providers/ai.js')
    const { embedding, chat, embeddingOptions, chatOptions } = models()

    expect(embedding).toMatchObject({ provider: 'openai.embedding', modelId: 'text-embedding-3-small' })
    expect(chat).toMatchObject({ modelId: 'gpt-6-luna' })
    expect(embeddingOptions).toEqual({ openai: { dimensions: 1536 } })
    expect(chatOptions).toEqual({ openai: { store: false } })
  })

  it('builds Gemini models when it is the default provider', async () => {
    vi.stubEnv('AI_PROVIDER', 'gemini')
    vi.stubEnv('AI_EMBEDDING_MODEL', '')
    vi.stubEnv('AI_CHAT_MODEL', '')
    vi.stubEnv('AI_EMBEDDING_DIMS', '768')

    const { models } = await import('../../app/providers/ai.js')
    const { embedding, chat, embeddingOptions } = models()

    expect(embedding).toMatchObject({ modelId: 'gemini-embedding-001' })
    expect(chat).toMatchObject({ modelId: 'gemini-3.5-flash-lite' })
    expect(embeddingOptions).toEqual({ google: { outputDimensionality: 768 } })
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

    await expect(import('../../config/ai.js')).rejects.toThrow('AI_PROVIDER must be openai or gemini')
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
