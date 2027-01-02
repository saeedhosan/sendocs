import { randomUUID } from 'node:crypto'
import { setTimeout } from 'node:timers/promises'

import fastify from 'fastify'

import { closeDatabase, migrateDatabase } from '../../app/providers/database.js'
import { models, useModels } from '../../app/providers/ai.js'
import { guidePrompt, systemPrompt } from '../../app/services/answerer.js'
import { countTokens } from '../../app/support/tokens.js'
import config from '../../config/ai.js'
import { type EvaluationCase, loadDataset } from '../datasets/loader.js'
import { loadBaseline } from '../scorer/baseline.js'
import { scoreCase } from '../scorer/score-case.js'
import { costOf, priceOf } from '../support/cost.js'
import { requireKeys } from '../support/environment.js'
import { pauseAfter } from '../support/free.js'
import { liveCases, mockCases } from './models.js'
import { type CaseResult, loadPreviousReport, saveReport } from './report.js'
import { runCase } from './run-case.js'
import { usageSoFar } from './usage.js'

export interface EvaluationOptions {
  live: boolean
  /** A live run on free models: it waits between cases to stay within their limits. */
  free: boolean
  /** The most a live run may cost, in US dollars. */
  maxCost: number
  /** How often to run each case. */
  repeat: number
  /** An earlier report to compare with. */
  comparePath: string | undefined
}

/** The most a case can cost: the embedding calls, and an answer plus a guidance call that each read every chunk. */
function worstCaseCost(item: EvaluationCase, chatModel: string, embeddingModel: string): number {
  const text = [systemPrompt, guidePrompt, item.question, ...item.history.flatMap((turn) => [turn.question, turn.answer]), ...item.chunks.map((chunk) => chunk.content)].join('\n')
  const tokens = 2 * countTokens(text)

  return costOf(priceOf(chatModel), 2 * tokens, config.answer.maxOutputTokens + config.answer.maxGuidanceTokens) +
    costOf(priceOf(embeddingModel), 3 * tokens, 0)
}

/** Run and score every case, write the report, and say whether the run passed. */
export async function evaluate({ live, free, maxCost, repeat, comparePath }: EvaluationOptions): Promise<boolean> {
  const mode = live ? 'live' : 'mock'
  const startedAt = new Date().toISOString()
  const dataset = await loadDataset()
  const baseline = loadBaseline()
  const previous = comparePath === undefined ? undefined : loadPreviousReport(comparePath, mode, dataset.hash)
  const runs = dataset.cases.flatMap((item) => Array.from({ length: repeat }, (_, index) => ({ item, attempt: index + 1 })))

  await migrateDatabase()
  const configured = models()
  const chatModel = `${configured.chatProviderName}/${configured.chatModelName}`
  const embeddingModel = configured.embeddingModelName
  if (live) {
    requireKeys(process.env, configured.chatProviderName, configured.embeddingProviderName)
    priceOf(chatModel)
    priceOf(embeddingModel)
  }

  // Usage is recorded by the service's own recorder, into the in-memory database.
  const logger = fastify({ logger: false }).log
  const source = live ? liveCases(configured, logger) : mockCases(configured)
  const results: CaseResult[] = []
  let stoppedEarly: string | null = null
  let usage: Awaited<ReturnType<typeof usageSoFar>>

  try {
    let pause = 0
    for (const { item, attempt } of runs) {
      if (pause > 0) await setTimeout(pause)
      if (live && (await usageSoFar(live)).costUsd + worstCaseCost(item, chatModel, embeddingModel) > maxCost) {
        stoppedEarly = `Case ${item.id} could take the run over its $${String(maxCost)} cost limit.`
        break
      }

      const started = performance.now()
      const outcome = await runCase(item, source, { ownerId: randomUUID(), otherOwnerId: randomUUID(), requestId: randomUUID() }, logger)
      if ((await usageSoFar(live)).events.some((event) => event.status === 'failed')) {
        // A missing answer would pass or fail checks for the wrong reason.
        stoppedEarly = `A model call failed in case ${item.id}.${free ? ' The free limit may be reached; the daily one resets at midnight Pacific time.' : ''}`
        break
      }

      const score = scoreCase(item, outcome, config.retrieval.limit)
      const durationMs = Math.round(performance.now() - started)
      results.push({
        id: item.id, attempt, category: item.category, question: item.question, history: item.history,
        passed: score.failures.length === 0, ...score,
        durationMs, answer: outcome.answer || outcome.message,
        retrieved: outcome.hits.map((hit) => ({ page: hit.page, score: Number(hit.score.toFixed(4)), content: hit.content }))
      })
      if (free) pause = pauseAfter({ chatCalls: outcome.prompts.length, embeddedTexts: outcome.embeddedTexts }, durationMs)
    }
    usage = await usageSoFar(live)
  } catch (error) {
    if (!live) throw error
    // The finished cases cost money, so their results are still reported.
    stoppedEarly = `The run failed: ${error instanceof Error ? error.message : String(error)}`
    usage = await usageSoFar(live)
  } finally {
    useModels()
    await closeDatabase()
  }

  return saveReport({
    mode, free, startedAt, stoppedEarly, dataset, repeat, results, usage, maxCost, previous,
    minimums: baseline.minimums[mode], maxDrop: baseline.maxDrop,
    chatModel: live ? chatModel : 'mock', embeddingModel: live ? embeddingModel : 'mock',
    servedChatModels: live ? [...source.servedModels] : []
  })
}
