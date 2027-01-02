import { APICallError, cosineSimilarity, embedMany, simulateReadableStream, wrapEmbeddingModel, wrapLanguageModel } from 'ai'
import { MockEmbeddingModelV4, MockLanguageModelV4 } from 'ai/test'
import type { FastifyBaseLogger } from 'fastify'

import { type Models, configuredIndexVersion, useModels } from '../../app/providers/ai.js'
import type { replaceChunks } from '../../app/services/chunk-store.js'
import { recordUsage } from '../../app/services/usage-recorder.js'
import { indexVersionFor } from '../../app/support/index-version.js'
import { countTokens } from '../../app/support/tokens.js'
import config from '../../config/ai.js'
import type { EvaluationCase, EvaluationFile } from '../datasets/loader.js'
import { mockSimilarity, vector } from '../support/vectors.js'

/** The models that answer the cases: the configured real ones, or mocks that follow each case's script. */
export interface CaseModels {
  indexVersion: Parameters<typeof replaceChunks>[3]
  /** Make the service use these models for a case, and forget the prompts of the one before. */
  start: (item: EvaluationCase) => void
  /** A vector for each chunk of a file, and how many texts were sent to get them. */
  embed: (file: EvaluationFile, scope: { ownerId: string; requestId: string }) => Promise<{ embeddings: number[][]; embedded: number }>
  /** Every prompt sent to the chat model since start(). */
  readonly prompts: unknown[]
  /** The exact model versions the provider reports back. */
  servedModels: Set<string>
  /** Why the last model call failed, which the service itself keeps from its callers. */
  readonly lastError: string | undefined
  /** How close a chunk is to the last question, before search drops weak matches. Real embeddings only. */
  similarity?: (content: string) => number
}

type ChatModel = Exclude<Models['chat'], string>

/** A provider's error in one line, such as "429 You exceeded your current quota". */
export function reasonOf(error: unknown): string {
  const status = APICallError.isInstance(error) && error.statusCode !== undefined ? `${String(error.statusCode)} ` : ''
  const message = error instanceof Error ? error.message : typeof error === 'string' ? error : JSON.stringify(error)

  return `${status}${message.replace(/\s+/g, ' ')}`.slice(0, 400)
}

/** Keeps the prompts a chat model is sent, the model versions it reports, and its last error. */
function observer() {
  let prompts: unknown[] = []
  let lastError: string | undefined
  const noted = async <T>(call: PromiseLike<T>): Promise<T> => {
    try {
      return await call
    } catch (error) {
      lastError = reasonOf(error)
      throw error
    }
  }
  const servedModels = new Set<string>()
  const observe = (model: ChatModel) => wrapLanguageModel({
    model,
    middleware: {
      specificationVersion: 'v4',
      wrapGenerate: async ({ doGenerate, params }) => {
        prompts.push(params.prompt)
        const result = await noted(doGenerate())
        if (result.response?.modelId) servedModels.add(result.response.modelId)

        return result
      },
      wrapStream: async ({ doStream, params }) => {
        prompts.push(params.prompt)
        const result = await noted(doStream())

        return {
          ...result,
          stream: result.stream.pipeThrough(new TransformStream({
            transform(part, controller) {
              if (part.type === 'response-metadata' && part.modelId) servedModels.add(part.modelId)
              if (part.type === 'error') lastError = reasonOf(part.error)
              controller.enqueue(part)
            }
          }))
        }
      }
    }
  })

  return { observe, noted, servedModels, prompts: () => prompts, lastError: () => lastError, reset: () => { prompts = []; lastError = undefined } }
}

export function liveCases(configured: Models, logger: FastifyBaseLogger): CaseModels {
  const { chat, embedding } = configured
  if (typeof chat === 'string' || typeof embedding === 'string' || embedding.specificationVersion === 'v2') throw new Error('The models must be model instances.')
  const { observe, noted, servedModels, prompts, lastError, reset } = observer()
  let question: number[][] = []
  const questionEmbedding = wrapEmbeddingModel({
    model: embedding,
    middleware: {
      specificationVersion: 'v4',
      wrapEmbed: async ({ doEmbed }) => {
        const result = await noted(doEmbed())
        question = result.embeddings

        return result
      }
    }
  })
  // Several cases ask about the same file, so each text is embedded once.
  const known = new Map<string, number[]>()

  return {
    indexVersion: configuredIndexVersion(),
    servedModels,
    get prompts() { return prompts() },
    get lastError() { return lastError() },
    similarity: (content) => Math.max(...question.map((vector) => cosineSimilarity(vector, known.get(content) ?? []))),
    start: () => {
      reset()
      useModels({ ...configured, chat: observe(chat), embedding: questionEmbedding })
    },
    embed: async (file, scope) => {
      const texts = file.chunks.map((chunk) => chunk.content)
      const fresh = [...new Set(texts)].filter((text) => !known.has(text))
      if (fresh.length > 0) {
        const started = performance.now()
        const { embeddings, usage } = await embedMany({ model: embedding, values: fresh, providerOptions: configured.embeddingOptions })
        fresh.forEach((text, index) => known.set(text, embeddings[index] ?? []))
        await recordUsage({
          ...scope, correlationId: scope.requestId, kind: 'embed_document',
          provider: configured.embeddingProviderName, model: configured.embeddingModelId,
          inputTokens: usage.tokens || countTokens(fresh.join('\n')),
          latencyMs: Math.round(performance.now() - started), status: 'ok'
        }, logger)
      }

      return { embeddings: texts.map((text) => known.get(text) ?? []), embedded: fresh.length }
    }
  }
}

const mockUsage = {
  inputTokens: { total: 10, noCache: 10, cacheRead: undefined, cacheWrite: undefined },
  outputTokens: { total: 5, text: 5, reasoning: undefined }
}
const mockFinish = { unified: 'stop' as const, raw: 'stop' }

/** Answers with the case's own `mockAnswer` and `mockGuidance`. */
function mockChat(item: EvaluationCase): ChatModel {
  return new MockLanguageModelV4({
    modelId: 'eval-mock-chat',
    doGenerate: () => item.mockGuidance === undefined
      ? Promise.reject(new Error(`Case ${item.id} made an unexpected guidance call.`))
      : Promise.resolve({ content: [{ type: 'text', text: item.mockGuidance }], finishReason: mockFinish, usage: mockUsage, warnings: [] }),
    doStream: () => Promise.resolve({
      stream: simulateReadableStream({ chunks: [
        { type: 'text-start', id: 'eval' },
        { type: 'text-delta', id: 'eval', delta: item.mockAnswer },
        { type: 'text-end', id: 'eval' },
        { type: 'finish', finishReason: mockFinish, usage: mockUsage }
      ] })
    })
  })
}

export function mockCases(configured: Models): CaseModels {
  const { observe, servedModels, prompts, lastError, reset } = observer()

  return {
    indexVersion: indexVersionFor('eval/mock-embedding', config.embeddingDims, config.chunks.version),
    servedModels,
    get prompts() { return prompts() },
    get lastError() { return lastError() },
    start: (item) => {
      reset()
      useModels({
        ...configured, chat: observe(mockChat(item)),
        // With a history, the question alone finds nothing: only the conversation leads to the relevant chunks.
        embedding: new MockEmbeddingModelV4({
          modelId: 'eval-mock-embedding',
          doEmbed: ({ values }) => Promise.resolve({
            embeddings: values.map((value) => vector(item.history.length > 0 && value === item.question ? 0 : 1, config.embeddingDims)), warnings: []
          })
        }),
        embeddingModelName: 'eval/mock-embedding', chatProviderName: 'mock', chatModelName: 'eval-mock-chat',
        embeddingProviderName: 'mock', embeddingModelId: 'eval-mock-embedding'
      })
    },
    embed: (file) => Promise.resolve({ embeddings: file.chunks.map((chunk) => vector(mockSimilarity(chunk), config.embeddingDims)), embedded: 0 })
  }
}
