import { createAnthropic } from '@ai-sdk/anthropic'
import { createDeepSeek } from '@ai-sdk/deepseek'
import { createGoogleGenerativeAI } from '@ai-sdk/google'
import { createGroq } from '@ai-sdk/groq'
import { createOpenAI } from '@ai-sdk/openai'
import { createOpenAICompatible } from '@ai-sdk/openai-compatible'
import { createXai } from '@ai-sdk/xai'
import type { EmbeddingModel, LanguageModel, Provider, embed, streamText } from 'ai'

import config from '../../config/ai.js'
import { type IndexVersion, indexVersionFor } from '../support/index-version.js'

type EmbeddingOptions = NonNullable<Parameters<typeof embed>[0]['providerOptions']>
type ChatOptions = NonNullable<Parameters<typeof streamText>[0]['providerOptions']>

interface ProviderConfig {
  driver: string
  key: string
  url: string
  store?: boolean
  models: { chat: string; embedding?: string }
}

/**
 * The chat model of the default provider and the embedding model of the
 * embedding provider, with the provider options every call passes: the
 * embedding vector length and, for OpenAI chat, no storage on its side.
 */
export interface Models {
  chat: LanguageModel
  embedding: EmbeddingModel
  /** Stored with each chunk, such as "openai/text-embedding-3-small". */
  embeddingModelName: string
  chatProviderName: string
  chatModelName: string
  embeddingProviderName: string
  embeddingModelId: string
  chatOptions: ChatOptions
  embeddingOptions: EmbeddingOptions
}

/** An embedding model with the options and names every call records. */
export interface EmbeddingTarget {
  model: EmbeddingModel
  options: EmbeddingOptions
  providerName: string
  modelId: string
}

let current: Models | undefined

const embeddingOverrides = new Map<string, EmbeddingTarget>()

/**
 * The AI SDK provider for a configured provider, chosen by its driver.
 */
function provider(name: string, { driver, key, url }: ProviderConfig): Provider {
  const settings = { apiKey: key, baseURL: url }

  switch (driver) {
    case 'openai':
      return createOpenAI(settings)
    case 'gemini':
      return createGoogleGenerativeAI(settings)
    case 'anthropic':
      return createAnthropic(settings)
    case 'xai':
      return createXai(settings)
    case 'groq':
      return createGroq(settings)
    case 'deepseek':
      return createDeepSeek(settings)
    case 'openai-compatible':
      return createOpenAICompatible({ name, ...settings })
    default:
      throw new Error(`AI provider "${name}" has an unknown driver "${driver}"`)
  }
}

/**
 * Provider options are keyed by the provider's own name in the AI SDK.
 */
function optionsKey(name: string, { driver }: ProviderConfig): string {
  if (driver === 'gemini') {
    return 'google'
  }

  return driver === 'openai-compatible' ? name : driver
}

function embeddingOptions(name: string, settings: ProviderConfig, dimensions: number): EmbeddingOptions {
  return {
    [optionsKey(name, settings)]: settings.driver === 'gemini' ? { outputDimensionality: dimensions } : { dimensions },
  }
}

function build(): Models {
  const chatName = config.default
  const embeddingName = config.defaultForEmbeddings
  const chat: ProviderConfig = config.providers[chatName]
  const embedding: ProviderConfig = config.providers[embeddingName]
  const dimensions = config.embeddingDims

  if (embedding.models.embedding === undefined) {
    throw new Error(`AI provider "${embeddingName}" has no embedding model`)
  }

  return {
    chat: provider(chatName, chat).languageModel(chat.models.chat),
    embedding: provider(embeddingName, embedding).embeddingModel(embedding.models.embedding),
    embeddingModelName: `${embeddingName}/${embedding.models.embedding}`,
    chatProviderName: chatName,
    chatModelName: chat.models.chat,
    embeddingProviderName: embeddingName,
    embeddingModelId: embedding.models.embedding,
    chatOptions: chat.driver === 'openai' ? { openai: { store: chat.store ?? false } } : {},
    embeddingOptions: embeddingOptions(embeddingName, embedding, dimensions),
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

/**
 * The index version the current settings write to: the embedding model,
 * AI_EMBEDDING_DIMS, and the chunking version. When it differs from the
 * active version, the API migrates the files to it.
 */
export function configuredIndexVersion(): IndexVersion {
  return indexVersionFor(models().embeddingModelName, config.embeddingDims, config.chunks.version)
}

/**
 * The embedding model that made an index version's vectors, so questions
 * and re-embedded files match it. The configured version uses models();
 * another, such as the active one during a migration, is built from its
 * provider's settings in config/ai.ts, which must still have a key.
 */
export function embeddingFor(version: IndexVersion): EmbeddingTarget {
  const override = embeddingOverrides.get(version.id)

  if (override !== undefined) {
    return override
  }

  if (version.id === configuredIndexVersion().id) {
    const { embedding, embeddingOptions: options, embeddingProviderName, embeddingModelId } = models()

    return { model: embedding, options, providerName: embeddingProviderName, modelId: embeddingModelId }
  }

  const settings = (config.providers as Record<string, ProviderConfig | undefined>)[version.provider]

  if (settings === undefined) {
    throw new Error(`AI provider "${version.provider}" is not configured`)
  }

  return {
    model: provider(version.provider, settings).embeddingModel(version.model),
    options: embeddingOptions(version.provider, settings, version.dims),
    providerName: version.provider,
    modelId: version.model,
  }
}

/**
 * Use another embedding model for one index version, such as a mock in
 * tests. Pass no model to remove it; pass no id to remove them all.
 */
export function useEmbeddingModel(id?: string, target?: EmbeddingTarget): void {
  if (id === undefined) {
    embeddingOverrides.clear()
  } else if (target === undefined) {
    embeddingOverrides.delete(id)
  } else {
    embeddingOverrides.set(id, target)
  }
}
