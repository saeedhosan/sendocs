import { usageEvents } from '../../app/models/usage-event.js'
import { db } from '../../app/providers/database.js'
import { costOf, priceOf } from '../support/cost.js'

/** What the run has used so far, read from the service's own usage records. Mock models cost nothing. */
export async function usageSoFar(live: boolean) {
  const events = await db().select().from(usageEvents)
  const byModel = [...new Set(events.map((event) => event.model))].map((model) => {
    const own = events.filter((event) => event.model === model)
    const inputTokens = own.reduce((sum, event) => sum + event.inputTokens, 0)
    const outputTokens = own.reduce((sum, event) => sum + event.outputTokens, 0)

    // From the token totals: the recorder rounds each small call to a whole micro-dollar.
    return { model, calls: own.length, inputTokens, outputTokens, costUsd: live ? costOf(priceOf(model), inputTokens, outputTokens) : 0 }
  })

  return { events, byModel, costUsd: byModel.reduce((sum, entry) => sum + entry.costUsd, 0) }
}
export type Usage = Awaited<ReturnType<typeof usageSoFar>>
