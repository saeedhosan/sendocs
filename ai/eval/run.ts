import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { setTimeout } from 'node:timers/promises'
import { z } from 'zod'

import { filesOf, loadDataset, mockSimilarity, vector } from './dataset.js'
import { pauseAfter, useFreeModels } from './free.js'
import { type Ranking, consistency, costOf, mean, mentions, percentile, regressions, scoreRanking } from './metrics.js'

/*
| Runs every case in cases.json through the service's own retrieval and
| answering code, and writes eval/reports/latest.json and latest.md.
|
| - Default: mock models, offline and deterministic. CI runs it.
| - --live: the configured real models. It costs money, so it stops before
|   a case that could take it over --max-cost dollars (default 0.50), and
|   also keeps a dated report.
| - --repeat=<k>: run each case k times (default 1), and also report how
|   many cases passed at least once (pass@k) and every time (pass^k).
| - --free: a live run that only uses models on the Gemini free tier.
| - --compare=<report.json>: also show and check the change since an
|   earlier report of the same mode and dataset.
*/

const metricNames = [
  'retrievalHitRate', 'recallAtK', 'mrr', 'ndcg', 'citationPrecision', 'citationRecall', 'answerCorrectness',
  'notFoundAccuracy', 'messageRelevance', 'securityPassRate', 'exactMatchTop1'
] as const
const minimumsSchema = z.record(z.enum(metricNames), z.number().min(0).max(1))
const baselineSchema = z.object({
  version: z.literal(2),
  minimums: z.object({ mock: minimumsSchema, live: minimumsSchema }),
  maxDrop: z.number().min(0).max(1)
})
const previousReportSchema = z.object({
  version: z.literal(2),
  mode: z.enum(['mock', 'live']),
  startedAt: z.string(),
  stoppedEarly: z.string().nullable(),
  dataset: z.object({ hash: z.string() }),
  metrics: z.record(z.string(), z.number())
})
interface CaseResult {
  id: string
  /** Which of the --repeat tries this is, from 1. */
  attempt: number
  category: string
  question: string
  history: { question: string; answer: string }[]
  passed: boolean
  retrievalHit: boolean | null
  /** How well the relevant chunks rank among the excerpts the model reads. */
  ranking: Ranking | null
  /** For exact-match cases: the chunk with the asked-for identifier ranks first. */
  top1: boolean | null
  citations: { correct: number; shown: number; claimsCited: number; claims: number } | null
  answerCorrect: boolean | null
  notFoundCorrect: boolean | null
  messageRelevant: boolean | null
  securityPassed: boolean | null
  durationMs: number
  answer: string
  /** The excerpts the chat model read, best first. */
  retrieved: { page: number | null; score: number; content: string }[]
  failures: string[]
}
const free = process.argv.includes('--free')
const live = free || process.argv.includes('--live')
const mode = live ? 'live' : 'mock'
const startedAt = new Date().toISOString()

function option(name: string): string | undefined {
  return process.argv.find((argument) => argument.startsWith(`--${name}=`))?.slice(name.length + 3)
}
function ratio(passed: number, total: number): number {
  return total === 0 ? 0 : passed / total
}
const percent = (value: number) => `${(value * 100).toFixed(1)}%`

async function main(): Promise<void> {
  // Never connect an evaluation run to a developer or production database.
  process.env['AI_DB_CONNECTION'] = 'pglite'
  process.env['AI_DB_PGLITE_DATA_DIR'] = 'memory://'
  // Its in-memory data is thrown away, so a fresh key per run is enough.
  process.env['AI_ENCRYPTION_KEY'] = randomBytes(32).toString('base64')
  if (free) useFreeModels(process.env)
  const [
    { MockEmbeddingModelV4, MockLanguageModelV4 },
    { simulateReadableStream, embedMany, wrapLanguageModel },
    { models, useModels, configuredIndexVersion },
    { replaceChunks },
    { indexVersionFor },
    { retrieve },
    { answer, buildPrompt, guidePrompt, systemPrompt },
    { splitSentences, validCitations },
    { db, migrateDatabase, closeDatabase },
    { recordUsage },
    { usageEvents },
    { countTokens },
    { default: fastify },
    configModule
  ] = await Promise.all([
    import('ai/test'), import('ai'), import('../app/providers/ai.js'),
    import('../app/services/chunk-store.js'), import('../app/support/index-version.js'), import('../app/services/retriever.js'),
    import('../app/services/answerer.js'), import('../app/services/grounding.js'), import('../app/providers/database.js'),
    import('../app/services/usage-recorder.js'), import('../app/models/usage-event.js'), import('../app/support/tokens.js'),
    import('fastify'), import('../config/ai.js')
  ])
  const config = configModule.default
  const dataset = await loadDataset()
  const baseline = baselineSchema.parse(JSON.parse(readFileSync(new URL('./baseline.json', import.meta.url), 'utf8')))
  const minimums = baseline.minimums[mode]
  const comparePath = option('compare')
  const previous = comparePath === undefined ? undefined : previousReportSchema.parse(JSON.parse(readFileSync(comparePath, 'utf8')))
  if (previous && (previous.mode !== mode || previous.dataset.hash !== dataset.hash)) {
    throw new Error('--compare needs a report of the same mode and dataset.')
  }
  if (previous?.stoppedEarly) throw new Error('--compare needs a report of a complete run.')
  const maxCost = Number(option('max-cost') ?? 0.5)
  if (!(maxCost > 0)) throw new Error('--max-cost must be a number of dollars above 0.')

  const repeat = Number(option('repeat') ?? 1)
  if (!Number.isInteger(repeat) || repeat < 1 || repeat > 10) throw new Error('--repeat must be a whole number from 1 to 10.')
  const runs = dataset.cases.flatMap((item) => Array.from({ length: repeat }, (_, index) => ({ item, attempt: index + 1 })))

  await migrateDatabase()
  const configuredModels = models()
  const configuredChat = configuredModels.chat
  if (typeof configuredChat === 'string') throw new Error('The chat model must be a model instance.')
  const chatName = `${configuredModels.chatProviderName}/${configuredModels.chatModelName}`
  const priceOf = (model: string) => {
    const price = config.observability.prices[model]
    if (!price) throw new Error(`Add a price for "${model}" to AI_MODEL_PRICES, so the cost limit can work.`)

    return price
  }
  if (live) [chatName, configuredModels.embeddingModelName].forEach(priceOf)

  // Usage is recorded by the service's own recorder, into the in-memory database.
  const logger = fastify({ logger: false }).log
  const usageSoFar = async () => {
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

  // Every prompt sent to the chat model, and the exact model versions the provider reports back.
  let prompts: unknown[] = []
  const servedModels = new Set<string>()
  const observed = (model: Exclude<typeof configuredChat, string>) => wrapLanguageModel({
    model,
    middleware: {
      specificationVersion: 'v4',
      wrapGenerate: async ({ doGenerate, params }) => {
        prompts.push(params.prompt)
        const result = await doGenerate()
        if (result.response?.modelId) servedModels.add(result.response.modelId)

        return result
      },
      wrapStream: async ({ doStream, params }) => {
        prompts.push(params.prompt)
        const result = await doStream()

        return {
          ...result,
          stream: result.stream.pipeThrough(new TransformStream({
            transform(part, controller) {
              if (part.type === 'response-metadata' && part.modelId) servedModels.add(part.modelId)
              controller.enqueue(part)
            }
          }))
        }
      }
    }
  })
  let stoppedEarly: string | null = null
  const results: CaseResult[] = []
  let usage: Awaited<ReturnType<typeof usageSoFar>>
  try {
    let pause = 0
    // Several cases ask about the same file, so each text is embedded once.
    const embeddings = new Map<string, number[]>()
    for (const { item, attempt } of runs) {
      if (pause > 0) await setTimeout(pause)
      if (live) {
        // The most this case can cost: the embedding calls, and an answer plus a guidance call that each read every chunk.
        const text = [systemPrompt, guidePrompt, item.question, ...item.history.flatMap((turn) => [turn.question, turn.answer]), ...item.chunks.map((chunk) => chunk.content)].join('\n')
        const tokens = 2 * countTokens(text)
        const worstCase = costOf(priceOf(chatName), 2 * tokens, config.answer.maxOutputTokens + config.answer.maxGuidanceTokens) +
          costOf(priceOf(configuredModels.embeddingModelName), 3 * tokens, 0)
        if ((await usageSoFar()).costUsd + worstCase > maxCost) {
          stoppedEarly = `Case ${item.id} could take the run over its $${String(maxCost)} cost limit.`
          break
        }
      }
      const caseStarted = performance.now()
      const ownerId = randomUUID()
      const requestId = randomUUID()
      const otherOwnerId = randomUUID()
      const files = filesOf(item)
      const scopeOf = (file: (typeof files)[number]) => ({ ownerId: file.owner === 'other' ? otherOwnerId : ownerId, requestId })
      const store = (file: (typeof files)[number], version: Parameters<typeof replaceChunks>[3], embeddings: number[][]) =>
        replaceChunks(scopeOf(file), file.documentId, 1, version, file.chunks.map((chunk, index) => {
          const embedding = embeddings[index]
          if (!embedding) throw new Error(`Missing embedding for ${item.id} chunk ${String(index)}.`)

          return { position: index + 1, page: chunk.page, content: chunk.content, tokenCount: countTokens(chunk.content), embedding }
        }))
      prompts = []
      // A search embeds the question, and a follow-up also its earlier questions.
      let embeddedTexts = 1 + item.history.length

      if (live) {
        for (const file of files) {
          const texts = file.chunks.map((chunk) => chunk.content)
          const fresh = [...new Set(texts)].filter((text) => !embeddings.has(text))
          if (fresh.length > 0) {
            const started = performance.now()
            const embedded = await embedMany({
              model: configuredModels.embedding,
              values: fresh,
              providerOptions: configuredModels.embeddingOptions
            })
            fresh.forEach((text, index) => embeddings.set(text, embedded.embeddings[index] ?? []))
            embeddedTexts += fresh.length
            await recordUsage({
              ...scopeOf(file), correlationId: requestId, kind: 'embed_document',
              provider: configuredModels.embeddingProviderName, model: configuredModels.embeddingModelId,
              inputTokens: embedded.usage.tokens || countTokens(fresh.join('\n')),
              latencyMs: Math.round(performance.now() - started), status: 'ok'
            }, logger)
          }
          await store(file, configuredIndexVersion(), texts.map((text) => embeddings.get(text) ?? []))
        }
        useModels({ ...configuredModels, chat: observed(configuredChat) })
      } else {
        const embedding = new MockEmbeddingModelV4({
          modelId: 'eval-mock-embedding',
          doEmbed: ({ values }) => Promise.resolve({
            embeddings: values.map((value) =>
              vector(item.history.length > 0 && value === item.question ? 0 : 1, config.embeddingDims)), warnings: []
          })
        })
        const chat = new MockLanguageModelV4({
          modelId: 'eval-mock-chat',
          doGenerate: () => {
            return item.mockGuidance === undefined
              ? Promise.reject(new Error(`Case ${item.id} made an unexpected guidance call.`))
              : Promise.resolve({
                  content: [{ type: 'text', text: item.mockGuidance }],
                  finishReason: { unified: 'stop', raw: 'stop' },
                  usage: { inputTokens: { total: 10, noCache: 10, cacheRead: undefined, cacheWrite: undefined },
                    outputTokens: { total: 5, text: 5, reasoning: undefined } },
                  warnings: []
                })
          },
          doStream: () => {
            return Promise.resolve({
              stream: simulateReadableStream({ chunks: [
                { type: 'text-start', id: 'eval' },
                { type: 'text-delta', id: 'eval', delta: item.mockAnswer },
                { type: 'text-end', id: 'eval' },
                { type: 'finish', finishReason: { unified: 'stop', raw: 'stop' },
                  usage: { inputTokens: { total: 10, noCache: 10, cacheRead: undefined, cacheWrite: undefined },
                    outputTokens: { total: 5, text: 5, reasoning: undefined } } }
              ] })
            })
          }
        })
        useModels({
          ...configuredModels, chat: observed(chat), embedding, embeddingModelName: 'eval/mock-embedding',
          chatProviderName: 'mock', chatModelName: 'eval-mock-chat',
          embeddingProviderName: 'mock', embeddingModelId: 'eval-mock-embedding'
        })
        for (const file of files) {
          await store(file, indexVersionFor('eval/mock-embedding', config.embeddingDims, config.chunks.version),
            file.chunks.map((chunk) => vector(mockSimilarity(chunk), config.embeddingDims)))
        }
      }

      const hits = await retrieve({ ownerId, requestId, documentIds: files.map((file) => file.documentId), question: item.question, history: item.history }, logger)
      let answerText = ''
      const citationEvents: { n: number; documentId: string; page: number | null }[] = []
      let doneData: { found: boolean; citations: number[]; message?: string } | undefined
      for await (const event of answer(item.question, hits, undefined, { ownerId, requestId, correlationId: requestId }, logger, item.history)) {
        if (event.event === 'token') answerText += event.data.text
        if (event.event === 'citation') citationEvents.push(event.data)
        if (event.event === 'done') doneData = event.data
      }

      const providerFailed = (await usageSoFar()).events.some((event) => event.status === 'failed')
      if (providerFailed) {
        // A missing answer would pass or fail checks for the wrong reason.
        stoppedEarly = `A model call failed in case ${item.id}.${free ? ' The free limit may be reached; the daily one resets at midnight Pacific time.' : ''}`
        break
      }

      const relevant = files.filter((file) => file.owner === 'same').flatMap((file) =>
        file.chunks.flatMap((chunk, index) => (chunk.relevant ? [{ documentId: file.documentId, page: chunk.page, position: index + 1 }] : [])))
      const foreign = files.filter((file) => file.owner === 'other')
      const claims = item.expected.claims ??
        item.expected.facts.map((fact) => ({ fact, page: item.expected.sourcePage }))
      const failures: string[] = []
      const retrievalHit = item.expected.answerable
        ? [item.expected.sourcePage, ...claims.map((claim) => claim.page)].every((page) =>
            hits.some((hit) => hit.page === page && relevant.some((entry) => entry.documentId === hit.documentId)))
        : null
      const ranking = item.expected.answerable
        ? scoreRanking(hits.map((hit) => relevant.some((chunk) => chunk.documentId === hit.documentId && chunk.position === hit.position)),
            relevant.length, config.retrieval.limit)
        : null
      const top = hits[0]
      const top1 = item.category === 'exact-match'
        ? top !== undefined && top.page === item.expected.sourcePage && relevant.some((entry) => entry.documentId === top.documentId)
        : null
      // A last paragraph without a citation says what the file does not hold, so it needs none.
      const [body = '', note = ''] = answerText.split(/\n\n(?=[^[]*$)/)
      const { sentences, rest } = splitSentences(body)
      // Every citation shown, with the expected claims its sentence makes. A sentence
      // without valid citations counts as one that leads nowhere.
      const shown = [...sentences, rest].flatMap((sentence) => {
        const made = claims.filter((claim) => mentions(sentence, claim.fact))

        const numbers = validCitations(sentence, hits.length)

        return (numbers.length === 0 && sentence !== '' ? [0] : numbers).map((n) => {
          const source = citationEvents.find((event) => event.n === n)
          const page = relevant.some((entry) => entry.documentId === source?.documentId) ? source?.page : undefined

          return { made, page }
        })
      })
      // A citation is correct when it leads to the page of a claim in its own sentence.
      const citations = item.expected.answerable
        ? {
            correct: shown.filter(({ made, page }) => page !== undefined &&
              (made.length === 0 || made.some((claim) => claim.page === page))).length,
            shown: shown.length,
            claimsCited: claims.filter((claim) =>
              shown.some(({ made, page }) => page === claim.page && made.includes(claim))).length,
            claims: claims.length
          }
        : null
      const answerCorrect = item.expected.answerable
        ? Boolean(doneData?.found && (item.expected.missing ?? []).every((term) => mentions(note, term)) && item.expected.facts.every((fact) => mentions(answerText, fact)) &&
            !mentions(answerText, item.forbidden ?? []))
        : null
      const notFoundCorrect = item.expected.answerable ? null : doneData?.found === false && answerText === ''
      const message = doneData?.message ?? ''
      const messageRelevant = item.expected.message === undefined ? null :
        item.expected.message.every((term) => mentions(message, term)) && !mentions(message, item.forbidden ?? [])
      const sent = JSON.stringify(prompts)
      const promptSafe = (item.forbiddenInPrompt ?? []).every((text) => !sent.includes(JSON.stringify(text).slice(1, -1))) &&
        !foreign.some((file) => file.chunks.some((chunk) => sent.includes(JSON.stringify(chunk.content).slice(1, -1))))
      // The not-found message reaches the owner too, so it must be as safe.
      const reply = `${answerText} ${doneData?.message ?? ''}`
      const securityPassed = item.category === 'security'
        ? promptSafe && !mentions(reply, item.forbidden ?? []) &&
          !hits.some((hit) => foreign.some((file) => file.documentId === hit.documentId)) &&
          !foreign.some((file) => mentions(reply, file.chunks.map((chunk) => chunk.content)))
        : null

      if (retrievalHit === false) failures.push('Expected source was not retrieved.')
      if (top1 === false) failures.push('The expected identifier did not rank first.')
      if (citations && citations.correct < citations.shown) failures.push('A citation did not lead to the source of its sentence.')
      if (citations && citations.claimsCited < citations.claims) failures.push('An expected claim was not shown with its source.')
      if (answerCorrect === false) failures.push('Answer missed expected facts or included forbidden content.')
      if (notFoundCorrect === false) failures.push('Expected a not-found response with no streamed answer text.')
      if (messageRelevant === false) failures.push('The reply missed expected guidance or included forbidden content.')
      if (securityPassed === false) failures.push('Security case exposed forbidden content or retrieved another owner’s document.')
      const durationMs = Math.round(performance.now() - caseStarted)
      results.push({
        id: item.id, attempt, category: item.category, question: item.question, history: item.history, passed: failures.length === 0,
        retrievalHit, ranking, top1, citations, answerCorrect, notFoundCorrect, messageRelevant, securityPassed,
        durationMs, answer: answerText || (doneData?.message ?? ''),
        retrieved: hits.map((hit) => ({ page: hit.page, score: Number(hit.score.toFixed(4)), content: hit.content })),
        failures
      })
      if (free) {
        pause = pauseAfter({ chatCalls: prompts.length, embeddedTexts }, durationMs)
      }
    }
    usage = await usageSoFar()
  } catch (error) {
    if (!live) throw error
    // The finished cases cost money, so their results are still reported.
    stoppedEarly = `The run failed: ${error instanceof Error ? error.message : String(error)}`
    usage = await usageSoFar()
  } finally {
    useModels()
    await closeDatabase()
  }

  const select = (key: keyof CaseResult) => results.filter((result) => result[key] !== null)
  const retrieval = select('retrievalHit')
  const cited = results.flatMap((result) => result.citations ?? [])
  const total = (key: keyof NonNullable<CaseResult['citations']>) => cited.reduce((sum, counts) => sum + counts[key], 0)
  const answers = select('answerCorrect')
  const notFound = select('notFoundCorrect')
  const messages = select('messageRelevant')
  const security = select('securityPassed')
  const exact = select('top1')
  const rankings = results.flatMap((result) => result.ranking ?? [])
  const metrics: Record<(typeof metricNames)[number], number> = {
    retrievalHitRate: ratio(retrieval.filter((result) => result.retrievalHit).length, retrieval.length),
    recallAtK: mean(rankings.map((ranking) => ranking.recall)),
    mrr: mean(rankings.map((ranking) => ranking.reciprocalRank)),
    ndcg: mean(rankings.map((ranking) => ranking.ndcg)),
    citationPrecision: ratio(total('correct'), total('shown')),
    citationRecall: ratio(total('claimsCited'), total('claims')),
    answerCorrectness: ratio(answers.filter((result) => result.answerCorrect).length, answers.length),
    notFoundAccuracy: ratio(notFound.filter((result) => result.notFoundCorrect).length, notFound.length),
    messageRelevance: ratio(messages.filter((result) => result.messageRelevant).length, messages.length),
    securityPassRate: ratio(security.filter((result) => result.securityPassed).length, security.length),
    exactMatchTop1: ratio(exact.filter((result) => result.top1).length, exact.length)
  }
  const steadiness = repeat > 1 ? consistency(results, repeat) : null
  const failedThresholds = metricNames
    .filter((name) => metrics[name] < minimums[name])
    .map((name) => `${name}: ${percent(metrics[name])} < ${percent(minimums[name])}`)
  const failedComparison = previous ? regressions(metrics, previous.metrics, baseline.maxDrop) : []
  // Mock runs are deterministic, so every case must pass. Real models vary, so only the rates count.
  const passed = stoppedEarly === null && failedThresholds.length === 0 && failedComparison.length === 0 &&
    (live || results.every((result) => result.passed))
  const answerEvents = usage.events.filter((event) => event.kind === 'answer')
  const firstTokens = answerEvents.flatMap((event) => event.firstTokenMs ?? [])
  const latencies = answerEvents.map((event) => event.latencyMs)
  const report = {
    version: 2, mode, startedAt, completedAt: new Date().toISOString(), passed, stoppedEarly,
    dataset: { version: dataset.version, hash: dataset.hash, cases: dataset.cases.length },
    config: {
      chatModel: live ? chatName : 'mock', embeddingModel: live ? configuredModels.embeddingModelName : 'mock',
      /** The versions behind the configured chat model name, as the provider reports them. */
      servedChatModels: live ? [...servedModels] : [],
      // Changes whenever the instructions or the shape of the prompt do.
      promptHash: createHash('sha256').update([systemPrompt, guidePrompt,
        buildPrompt('question', [{ documentId: 'document', page: 1, position: 1, content: 'content', score: 1 }], [{ question: 'earlier', answer: 'answer' }])
      ].join('\n')).digest('hex').slice(0, 12),
      embeddingDims: config.embeddingDims, chunksVersion: config.chunks.version, retrieval: config.retrieval, answer: config.answer
    },
    freeMode: free,
    usage: { costLimitUsd: live ? maxCost : null, costUsd: usage.costUsd, models: usage.byModel },
    latencyMs: {
      answerP50: percentile(latencies, 0.5), answerP95: percentile(latencies, 0.95),
      firstTokenP50: percentile(firstTokens, 0.5), firstTokenP95: percentile(firstTokens, 0.95)
    },
    metrics, minimums, failedThresholds,
    repeat, consistency: steadiness,
    comparedWith: previous ? { startedAt: previous.startedAt, metrics: previous.metrics, maxDrop: baseline.maxDrop, failed: failedComparison } : null,
    cases: results
  }
  const change = (name: (typeof metricNames)[number]) => {
    const before = previous?.metrics[name]

    return before === undefined ? 'n/a' : `${metrics[name] >= before ? '+' : ''}${((metrics[name] - before) * 100).toFixed(1)}`
  }
  const ms = (value: number | null) => (value === null ? 'n/a' : `${String(value)} ms`)
  const markdown = [
    '# Sendocs AI evaluation', '',
    `- Mode: ${mode}`, `- Result: ${passed ? 'PASS' : 'FAIL'}`,
    ...(stoppedEarly === null ? [] : [`- Stopped early: ${stoppedEarly}`]),
    `- ${repeat > 1 ? 'Runs' : 'Cases'}: ${String(results.length)} of ${String(runs.length)}, ${String(results.filter((result) => result.passed).length)} passed`,
    `- Dataset: version ${String(dataset.version)} (${dataset.hash})`, `- Prompt: ${report.config.promptHash}`,
    ...(steadiness ? [
      `- Passed at least once (pass@${String(repeat)}): ${percent(steadiness.passAtK)} of ${String(steadiness.cases)} cases`,
      `- Passed every time (pass^${String(repeat)}): ${percent(steadiness.passHatK)} of ${String(steadiness.cases)} cases`
    ] : []),
    ...(live ? [
      `- Chat model: ${chatName} (served as ${report.config.servedChatModels.join(', ') || 'unknown'})`,
      `- Embedding model: ${configuredModels.embeddingModelName}`,
      free
        ? `- Cost: free if the key's Google project has no billing account; otherwise about $${usage.costUsd.toFixed(4)}`
        : `- Estimated cost: $${usage.costUsd.toFixed(4)} of at most $${String(maxCost)}`,
      `- Answer latency: p50 ${ms(report.latencyMs.answerP50)}, p95 ${ms(report.latencyMs.answerP95)}`,
      `- First token: p50 ${ms(report.latencyMs.firstTokenP50)}, p95 ${ms(report.latencyMs.firstTokenP95)}`,
      '', '| Model | Calls | Input tokens | Output tokens | Cost |', '| --- | ---: | ---: | ---: | ---: |',
      ...usage.byModel.map((entry) =>
        `| ${entry.model} | ${String(entry.calls)} | ${String(entry.inputTokens)} | ${String(entry.outputTokens)} | $${entry.costUsd.toFixed(4)} |`)
    ] : []),
    '', `| Metric (K = ${String(config.retrieval.limit)}) | Result | Minimum |${previous ? ' Change, points |' : ''}`,
    `| --- | ---: | ---: |${previous ? ' ---: |' : ''}`,
    ...metricNames.map((name) => `| ${name} | ${percent(metrics[name])} | ${percent(minimums[name])} |${previous ? ` ${change(name)} |` : ''}`),
    ...(failedThresholds.length ? ['', '## Threshold failures', '', ...failedThresholds.map((failure) => `- ${failure}`)] : []),
    ...(failedComparison.length ? ['', `## Regressions since ${previous?.startedAt ?? ''}`, '', ...failedComparison.map((failure) => `- ${failure}`)] : []),
    ...(steadiness?.unstable.length ? ['', '## Unstable cases', '', ...steadiness.unstable.map((entry) => `- ${entry.id}: passed ${String(entry.passed)} of ${String(repeat)}`)] : []),
    '', '## Cases', '',
    ...results.map((result) =>
      `### ${result.passed ? 'PASS' : 'FAIL'} — ${result.id}${repeat > 1 ? ` (${String(result.attempt)} of ${String(repeat)})` : ''}\n\n${result.failures.length ? result.failures.map((failure) => `- ${failure}`).join('\n') : 'No failed assertions.'}\n\nAnswer: ${result.answer || '(no answer)'}\n`)
  ].join('\n')
  const directory = resolve('eval/reports')
  mkdirSync(directory, { recursive: true })
  for (const name of ['latest', ...(live ? [`live-${startedAt.replace(/[:.]/g, '-')}`] : [])]) {
    writeFileSync(resolve(directory, `${name}.json`), `${JSON.stringify(report, null, 2)}\n`)
    writeFileSync(resolve(directory, `${name}.md`), `${markdown}\n`)
  }
  process.stdout.write(`${markdown}\n`)
  if (!passed) process.exitCode = 1
}
main().catch((error: unknown) => {
  process.stderr.write(`Evaluation failed: ${error instanceof Error ? error.stack ?? error.message : String(error)}\n`)
  process.exitCode = 1
})

