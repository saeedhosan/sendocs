import { gte, sql } from 'drizzle-orm'

import config from '../../config/ai.js'
import { usageEvents } from '../models/usage-event.js'
import { models } from '../providers/ai.js'
import { db } from '../providers/database.js'
import { ApiError } from '../support/errors.js'

/**
 * Refuse new AI work once today's recorded cost (UTC) reaches the owner's or
 * the total daily budget, or when a model has no price, so its cost would be
 * unknown. Work already running still finishes.
 */
export async function checkBudget(ownerId: string): Promise<void> {
  const { chatProviderName, chatModelName, embeddingProviderName, embeddingModelId } = models()

  for (const model of [`${chatProviderName}/${chatModelName}`, `${embeddingProviderName}/${embeddingModelId}`]) {
    if (config.observability.prices[model] === undefined) {
      throw new ApiError('ai_model_unpriced', `Add a price for "${model}" to AI_MODEL_PRICES.`, 503)
    }
  }

  const today = new Date()
  today.setUTCHours(0, 0, 0, 0)

  const [spent] = await db()
    .select({
      total: sql`coalesce(sum(${usageEvents.costMicros}), 0)`.mapWith(Number),
      owner: sql`coalesce(sum(${usageEvents.costMicros}) filter (where ${usageEvents.ownerId} = ${ownerId}), 0)`.mapWith(Number),
    })
    .from(usageEvents)
    .where(gte(usageEvents.createdAt, today))

  if (spent === undefined || spent.owner >= config.budgets.ownerDaily * 1_000_000 || spent.total >= config.budgets.daily * 1_000_000) {
    throw new ApiError('ai_budget_exceeded', 'Ask AI has reached its limit for today. It resets at midnight UTC.', 429)
  }
}
