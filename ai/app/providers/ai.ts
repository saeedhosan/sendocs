import { createGoogleGenerativeAI } from '@ai-sdk/google'
import { createOpenAI } from '@ai-sdk/openai'
import type { EmbeddingModel, LanguageModel, embed, streamText } from 'ai'

import config from '../../config/ai.js'

type EmbeddingOptions = NonNullable<Parameters<typeof embed>[0]['providerOptions']>
type ChatOptions = NonNullable<Parameters<typeof streamText>[0]['providerOptions']>

/**
 * The models of the default provider, with the provider options every
 * call passes: the embedding vector length and, for chat, no storage on
 * the provider's side.
 */
export interface Models {
  embedding: EmbeddingModel
  chat: LanguageModel
  embeddingOptions: EmbeddingOptions
  chatOptions: ChatOptions
}

let current: Models | undefined

function build(): Models {
  const dimensions = config.embeddingDims

  if (config.default === 'gemini') {
    const { key, url, models } = config.providers.gemini
    const google = createGoogleGenerativeAI({ apiKey: key, baseURL: url })

    return {
      embedding: google.embedding(models.embedding),
      chat: google(models.chat),
      embeddingOptions: { google: { outputDimensionality: dimensions } },
      chatOptions: {},
    }
  }

  const { key, url, store, models } = config.providers.openai
  const openai = createOpenAI({ apiKey: key, baseURL: url })

  return {
    embedding: openai.embedding(models.embedding),
    chat: openai(models.chat),
    embeddingOptions: { openai: { dimensions } },
    chatOptions: { openai: { store } },
  }
}

/**
 * The models for this process, built on first use from config/ai.ts.
 */
export function models(): Models {
  current ??= build()

  return current
}

/**
 * Replace the models, such as with the AI SDK's mock models in tests.
 * Pass nothing to build them from config again on next use.
 */
export function useModels(models?: Models): void {
  current = models
}
