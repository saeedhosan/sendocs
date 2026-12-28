import { APICallError, RetryError, wrapEmbeddingModel, wrapLanguageModel } from 'ai'
import { eq, gte, lt, sql } from 'drizzle-orm'
import type { FastifyBaseLogger } from 'fastify'

import config from '../../config/ai.js'
import { spend } from '../models/spend.js'
import { models } from '../providers/ai.js'
import { db } from '../providers/database.js'
import { ApiError } from '../support/errors.js'
import { countTokens } from '../support/tokens.js'

/** Who a provider call is paid for, and where its problems are logged. */
export interface SpendScope {
  ownerId: string
  correlationId?: string
  logger?: FastifyBaseLogger | undefined
}

type ChatModel = Parameters<typeof wrapLanguageModel>[0]['model']
type EmbeddingModel = Parameters<typeof wrapEmbeddingModel>[0]['model']

const day = 24 * 60 * 60 * 1000

/**
 * The price of a "provider/model". A model without one is refused, never
 * treated as free; a free model needs an explicit price of zero.
 */
function priceOf(model: string) {
  const price = config.prices[model]

  if (price === undefined) {
    throw new ApiError('ai_model_unpriced', `No price is configured for the AI model "${model}".`, 503)
  }

  return price
}

/** The cost of one call in millionths of a dollar, rounded up. */
export function costOf(model: string, inputTokens: number, outputTokens = 0): number {
  const price = priceOf(model)

  return Math.ceil(inputTokens * price.inputPerMillion + outputTokens * price.outputPerMillion)
}

/** The configured models that every call would refuse, to report at startup. */
export function unpricedModels(): string[] {
  const { chatProviderName, chatModelName, embeddingModelName } = models()

  return [`${chatProviderName}/${chatModelName}`, embeddingModelName].filter((name) => config.prices[name] === undefined)
}

function budgetExceeded(now: Date): ApiError {
  const resetsAt = new Date(startOfDay(now).getTime() + day)

  return new ApiError('ai_budget_exceeded', 'Ask AI has reached its limit for today. It resets at midnight UTC.', 429, {
    resetsAt: resetsAt.toISOString(),
  })
}

function startOfDay(now: Date): Date {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()))
}

/**
 * Set aside the highest cost of one call, or throw when it could pass a
 * daily budget. One lock makes reservations take turns, so simultaneous
 * calls cannot pass a budget together. When the database cannot confirm
 * the budget, the call is refused.
 */
async function reserve(costMicros: number, scope: SpendScope): Promise<string | null> {
  if (costMicros === 0) {
    return null
  }

  const now = new Date()
  const today = startOfDay(now)
  let exceeded: 'owner' | 'total' | undefined
  let id: string | undefined

  try {
    await db().transaction(async (tx) => {
      await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended('ai_spend', 0))`)
      // Yesterday stays, as a call that ran over midnight may still correct its row.
      await tx.delete(spend).where(lt(spend.createdAt, new Date(today.getTime() - day)))

      const [spent] = await tx
        .select({
          total: sql`coalesce(sum(${spend.costMicros}), 0)`.mapWith(Number),
          owner: sql`coalesce(sum(${spend.costMicros}) filter (where ${eq(spend.ownerId, scope.ownerId)}), 0)`.mapWith(Number),
        })
        .from(spend)
        .where(gte(spend.createdAt, today))
      const { total = 0, owner = 0 } = spent ?? {}

      if (owner + costMicros > config.budgets.ownerDaily * 1_000_000) {
        exceeded = 'owner'
      } else if (total + costMicros > config.budgets.daily * 1_000_000) {
        exceeded = 'total'
      } else {
        const [row] = await tx.insert(spend).values({ ownerId: scope.ownerId, costMicros, createdAt: now }).returning({ id: spend.id })
        id = row?.id
      }
    })
  } catch (error) {
    scope.logger?.error({ event: 'ai.budget_check_failed', correlationId: scope.correlationId, error }, 'Could not check the AI budget')

    throw new ApiError('ai_unavailable', 'The AI budget could not be checked.', 503)
  }

  if (exceeded !== undefined) {
    scope.logger?.warn({ event: 'ai.budget_exceeded', correlationId: scope.correlationId, ownerId: scope.ownerId, budget: exceeded, costMicros }, 'AI daily budget reached')

    throw budgetExceeded(now)
  }

  return id ?? null
}

/** Replace a reservation with the real cost. If that fails, the higher estimate stands. */
async function settle(id: string | null, costMicros: number, scope: SpendScope): Promise<void> {
  if (id === null) {
    return
  }

  try {
    await db().update(spend).set({ costMicros }).where(eq(spend.id, id))
  } catch (error) {
    scope.logger?.error({ event: 'ai.budget_settle_failed', correlationId: scope.correlationId, error }, 'Could not correct a reserved AI cost')
  }
}

/**
 * Run one provider call inside a reservation. A call the provider answered
 * with an error status was not billed, so its reservation is given back.
 * After a timeout or a lost connection the cost is unknown, and it stays.
 */
async function reserved<T>(costMicros: number, scope: SpendScope, call: (id: string | null) => PromiseLike<T>): Promise<T> {
  const id = await reserve(costMicros, scope)

  try {
    return await call(id)
  } catch (error) {
    if (APICallError.isInstance(error) && (error.statusCode ?? 0) >= 400) {
      await settle(id, 0, scope)
    }

    throw error
  }
}

/** The most tokens a text can be: every token covers at least one byte. */
function maxTokens(value: unknown): number {
  return Buffer.byteLength(typeof value === 'string' ? value : JSON.stringify(value))
}

/**
 * The chat model, with every attempt, retries included, paid from the
 * daily budgets. `filePages` is the page count of an attached file, whose
 * bytes say nothing about its tokens.
 */
export function guardedChat(scope: SpendScope, filePages = 0): ReturnType<typeof wrapLanguageModel> {
  const { chat, chatProviderName, chatModelName } = models()
  const model = `${chatProviderName}/${chatModelName}`

  type Middleware = Exclude<Parameters<typeof wrapLanguageModel>[0]['middleware'], unknown[]>
  type Params = Parameters<NonNullable<Middleware['wrapGenerate']>>[0]['params']

  const highestCost = ({ prompt, maxOutputTokens }: Params): number => {
    const text = prompt.map(({ role, content }) => ({
      role,
      content: typeof content === 'string' ? content : content.filter((part) => part.type !== 'file'),
    }))

    return costOf(model, maxTokens(text) + filePages * config.scans.maxPageTokens, maxOutputTokens ?? config.scans.maxOutputTokens)
  }

  const settleUsage = async (id: string | null, usage: { inputTokens: { total: number | undefined }; outputTokens: { total: number | undefined } }): Promise<void> => {
    const input = usage.inputTokens.total
    const output = usage.outputTokens.total

    // Without a full count the cost is unknown, so the reservation stays.
    if (input !== undefined && output !== undefined) {
      await settle(id, costOf(model, input, output), scope)
    }
  }

  return wrapLanguageModel({
    model: chat as ChatModel,
    middleware: {
      specificationVersion: 'v4',
      wrapGenerate: ({ doGenerate, params }) =>
        reserved(highestCost(params), scope, async (id) => {
          const result = await doGenerate()
          await settleUsage(id, result.usage)

          return result
        }),
      wrapStream: ({ doStream, params }) =>
        reserved(highestCost(params), scope, async (id) => {
          const { stream, ...rest } = await doStream()

          // A stream that stops before its "finish" part keeps its reservation.
          const settled = stream.pipeThrough(
            new TransformStream({
              async transform(part, controller) {
                if (part.type === 'finish') {
                  await settleUsage(id, part.usage)
                }

                controller.enqueue(part)
              },
            }),
          )

          return { ...rest, stream: settled }
        }),
    },
  })
}

/**
 * The embedding model, with every batch and retry paid from the daily
 * budgets. A provider that reports no usage, such as Gemini, gets a local
 * token count instead.
 */
export function guardedEmbedding(scope: SpendScope): ReturnType<typeof wrapEmbeddingModel> {
  const { embedding, embeddingProviderName, embeddingModelId } = models()
  const model = `${embeddingProviderName}/${embeddingModelId}`

  return wrapEmbeddingModel({
    model: embedding as EmbeddingModel,
    middleware: {
      specificationVersion: 'v4',
      wrapEmbed: ({ doEmbed, params }) =>
        reserved(costOf(model, params.values.reduce((sum, value) => sum + maxTokens(value), 0)), scope, async (id) => {
          const result = await doEmbed()
          const usage = result.usage ?? { tokens: params.values.reduce((sum, value) => sum + countTokens(value), 0) }
          await settle(id, costOf(model, usage.tokens), scope)

          return { ...result, usage }
        }),
    },
  })
}

/**
 * The guard's own refusal behind a failed AI SDK call, if that is why it
 * failed. The SDK wraps an error thrown on a retry in a RetryError.
 */
export function refusal(error: unknown): ApiError | undefined {
  const cause = RetryError.isInstance(error) ? error.lastError : error

  return cause instanceof ApiError ? cause : undefined
}
