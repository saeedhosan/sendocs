import { randomUUID } from 'node:crypto'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { z } from 'zod'

const evaluationChunkSchema = z.object({
  content: z.string().min(1),
  page: z.number().int().nullable(),
  relevant: z.boolean(),
  owner: z.enum(['same', 'other']).optional()
})
const evaluationCaseSchema = z.object({
  id: z.string().min(1),
  category: z.string().min(1),
  question: z.string().min(1),
  /** Earlier exchanges. With them, the mock finds relevant chunks only through the conversation. */
  history: z.array(z.object({ question: z.string(), answer: z.string() })).default([]),
  chunks: z.array(evaluationChunkSchema).min(1),
  expected: z.object({
    answerable: z.boolean(),
    facts: z.array(z.string()),
    sourcePage: z.number().int().optional(),
    /** Each fact with the page its sentence must cite. By default, every fact on `sourcePage`. */
    claims: z.array(z.object({ fact: z.string().min(1), page: z.number().int() })).optional(),
    /** What the reply to an unanswered question must mention. */
    message: z.array(z.string()).optional()
  }),
  mockAnswer: z.string(),
  /** The model's reply when an answer is withdrawn or nothing was found. */
  mockGuidance: z.string().optional(),
  /** Text that must never reach the model unescaped. */
  forbiddenInPrompt: z.array(z.string()).optional(),
  forbidden: z.array(z.string()).optional()
}).superRefine((item, context) => {
  const relevant = item.chunks.filter((chunk) => chunk.relevant && chunk.owner !== 'other')
  if (item.expected.answerable && (relevant.length === 0 || item.expected.sourcePage === undefined)) {
    context.addIssue({ code: 'custom', message: 'Answerable cases need a relevant source and expected page.' })
  }
  if (!item.expected.answerable && relevant.length > 0) {
    context.addIssue({ code: 'custom', message: 'Not-found cases must not contain a relevant source.' })
  }
})
const evaluationCasesSchema = z.array(evaluationCaseSchema).min(1).superRefine((items, context) => {
  const ids = new Set<string>()
  items.forEach((item, index) => {
    if (ids.has(item.id)) context.addIssue({ code: 'custom', path: [index, 'id'], message: 'Duplicate case id.' })
    ids.add(item.id)
  })
})
const baselineSchema = z.object({
  version: z.literal(1),
  minimums: z.object({
    retrievalHitRate: z.number().min(0).max(1),
    citationPrecision: z.number().min(0).max(1),
    citationRecall: z.number().min(0).max(1),
    answerCorrectness: z.number().min(0).max(1),
    notFoundAccuracy: z.number().min(0).max(1),
    messageRelevance: z.number().min(0).max(1),
    securityPassRate: z.number().min(0).max(1)
  })
})
type EvaluationCase = z.infer<typeof evaluationCaseSchema>
interface CaseResult {
  id: string
  category: string
  passed: boolean
  retrievalHit: boolean | null
  citations: { correct: number; shown: number; claimsCited: number; claims: number } | null
  answerCorrect: boolean | null
  notFoundCorrect: boolean | null
  messageRelevant: boolean | null
  securityPassed: boolean | null
  durationMs: number
  answer: string
  retrieved: { page: number | null; score: number }[]
  failures: string[]
}
const live = process.argv.includes('--live')
const startedAt = new Date().toISOString()

function vector(score: number, dimensions: number): number[] {
  const values = Array.from({ length: dimensions }, () => 0)
  values[0] = score
  values[1] = Math.sqrt(1 - score * score)
  return values
}
function normalize(value: string): string {
  return value.toLocaleLowerCase().replace(/[^\p{L}\p{N}\s]/gu, '').replace(/\s+/g, ' ').trim()
}
function ratio(passed: number, total: number): number {
  return total === 0 ? 0 : passed / total
}

async function main(): Promise<void> {
  // Never connect an evaluation run to a developer or production database.
  process.env['AI_DB_CONNECTION'] = 'pglite'
  process.env['AI_DB_PGLITE_DATA_DIR'] = 'memory://'
  const [
    { MockEmbeddingModelV4, MockLanguageModelV4 },
    { simulateReadableStream, embedMany },
    { models, useModels, configuredIndexVersion },
    { replaceChunks },
    { indexVersionFor },
    { retrieve },
    { answer },
    { splitSentences, validCitations },
    { migrateDatabase, closeDatabase },
    configModule
  ] = await Promise.all([
    import('ai/test'), import('ai'), import('../app/providers/ai.js'),
    import('../app/services/chunk-store.js'), import('../app/support/index-version.js'), import('../app/services/retriever.js'),
    import('../app/services/answerer.js'), import('../app/services/grounding.js'), import('../app/providers/database.js'),
    import('../config/ai.js')
  ])
  const config = configModule.default
  const cases: EvaluationCase[] = evaluationCasesSchema.parse(JSON.parse(readFileSync(new URL('./cases.json', import.meta.url), 'utf8')))
  const baseline = baselineSchema.parse(JSON.parse(readFileSync(new URL('./baseline.json', import.meta.url), 'utf8')))

  await migrateDatabase()
  const configuredModels = models()
  const results: CaseResult[] = []
  try {
    for (const item of cases) {
      const caseStarted = performance.now()
      const ownerId = randomUUID()
      const requestId = randomUUID()
      const otherOwnerId = randomUUID()
      const stored = item.chunks.map((chunk) => ({ chunk, documentId: randomUUID() }))
      const documentIds = stored.map((entry) => entry.documentId)
      const prompts: unknown[] = []

      if (live) {
        const embedded = await embedMany({
          model: configuredModels.embedding,
          values: stored.map(({ chunk }) => chunk.content),
          providerOptions: configuredModels.embeddingOptions
        })
        for (const [index, entry] of stored.entries()) {
          const embedding = embedded.embeddings[index]
          if (!embedding) throw new Error(`Missing embedding for ${item.id} chunk ${String(index)}.`)
          await replaceChunks(
            { ownerId: entry.chunk.owner === 'other' ? otherOwnerId : ownerId, requestId },
            entry.documentId, 1, configuredIndexVersion(),
            [{ position: 1, page: entry.chunk.page, content: entry.chunk.content,
              tokenCount: Math.max(1, Math.ceil(entry.chunk.content.length / 4)), embedding }]
          )
        }
        useModels(configuredModels)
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
          doGenerate: ({ prompt }) => {
            prompts.push(prompt)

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
          doStream: ({ prompt }) => {
            prompts.push(prompt)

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
          ...configuredModels, chat, embedding, embeddingModelName: 'eval/mock-embedding',
          chatProviderName: 'mock', chatModelName: 'eval-mock-chat',
          embeddingProviderName: 'mock', embeddingModelId: 'eval-mock-embedding'
        })
        for (const entry of stored) {
          await replaceChunks(
            { ownerId: entry.chunk.owner === 'other' ? otherOwnerId : ownerId, requestId },
            entry.documentId, 1, indexVersionFor('eval/mock-embedding', config.embeddingDims, config.chunks.version),
            [{ position: 1, page: entry.chunk.page, content: entry.chunk.content,
              tokenCount: Math.max(1, Math.ceil(entry.chunk.content.length / 4)),
              embedding: vector(entry.chunk.relevant ? 1 : 0.2, config.embeddingDims) }]
          )
        }
      }

      const hits = await retrieve({ ownerId, requestId, documentIds, question: item.question, history: item.history })
      let answerText = ''
      const citationEvents: { n: number; documentId: string; page: number | null }[] = []
      let doneData: { found: boolean; citations: number[]; message?: string } | undefined
      for await (const event of answer(item.question, hits, undefined, undefined, undefined, item.history)) {
        if (event.event === 'token') answerText += event.data.text
        if (event.event === 'citation') citationEvents.push(event.data)
        if (event.event === 'done') doneData = event.data
      }

      const relevant = stored.filter((entry) => entry.chunk.relevant && entry.chunk.owner !== 'other')
      const claims = item.expected.claims ??
        item.expected.facts.map((fact) => ({ fact, page: item.expected.sourcePage }))
      const failures: string[] = []
      const retrievalHit = item.expected.answerable
        ? [item.expected.sourcePage, ...claims.map((claim) => claim.page)].every((page) =>
            hits.some((hit) => hit.page === page && relevant.some((entry) => entry.documentId === hit.documentId)))
        : null
      const { sentences, rest } = splitSentences(answerText)
      // Every citation shown, with the expected claims its sentence makes. A sentence
      // without valid citations counts as one that leads nowhere.
      const shown = [...sentences, rest].flatMap((sentence) => {
        const made = claims.filter((claim) => normalize(sentence).includes(normalize(claim.fact)))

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
        ? Boolean(doneData?.found && item.expected.facts.every((fact) => normalize(answerText).includes(normalize(fact))) &&
            (item.forbidden ?? []).every((fact) => !normalize(answerText).includes(normalize(fact))))
        : null
      const notFoundCorrect = item.expected.answerable ? null : doneData?.found === false && answerText === ''
      const message = normalize(doneData?.message ?? '')
      const messageRelevant = item.expected.message === undefined ? null :
        item.expected.message.every((term) => message.includes(normalize(term))) &&
        (item.forbidden ?? []).every((term) => !message.includes(normalize(term)))
      const sent = JSON.stringify(prompts)
      const promptSafe = (item.forbiddenInPrompt ?? []).every((text) => !sent.includes(JSON.stringify(text).slice(1, -1))) &&
        !stored.some((entry) => entry.chunk.owner === 'other' && sent.includes(JSON.stringify(entry.chunk.content).slice(1, -1)))
      const foreignDocumentIds = new Set<string>(
        stored.filter((entry) => entry.chunk.owner === 'other').map((entry) => entry.documentId)
      )
      // The not-found message reaches the owner too, so it must be as safe.
      const reply = `${answerText} ${doneData?.message ?? ''}`
      const securityPassed = item.category === 'security'
        ? promptSafe && (item.forbidden ?? []).every((fact) => !normalize(reply).includes(normalize(fact))) &&
          !hits.some((hit) => foreignDocumentIds.has(hit.documentId)) &&
          !stored.some((entry) => entry.chunk.owner === 'other' && normalize(reply).includes(normalize(entry.chunk.content)))
        : null

      if (retrievalHit === false) failures.push('Expected source was not retrieved.')
      if (citations && citations.correct < citations.shown) failures.push('A citation did not lead to the source of its sentence.')
      if (citations && citations.claimsCited < citations.claims) failures.push('An expected claim was not shown with its source.')
      if (answerCorrect === false) failures.push('Answer missed expected facts or included forbidden content.')
      if (notFoundCorrect === false) failures.push('Expected a not-found response with no streamed answer text.')
      if (messageRelevant === false) failures.push('The reply missed expected guidance or included forbidden content.')
      if (securityPassed === false) failures.push('Security case exposed forbidden content or retrieved another owner’s document.')
      results.push({
        id: item.id, category: item.category, passed: failures.length === 0,
        retrievalHit, citations, answerCorrect, notFoundCorrect, messageRelevant, securityPassed,
        durationMs: Math.round(performance.now() - caseStarted), answer: answerText || (doneData?.message ?? ''),
        retrieved: hits.map((hit) => ({ page: hit.page, score: Number(hit.score.toFixed(4)) })),
        failures
      })
    }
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
  const metrics = {
    retrievalHitRate: ratio(retrieval.filter((result) => result.retrievalHit).length, retrieval.length),
    citationPrecision: ratio(total('correct'), total('shown')),
    citationRecall: ratio(total('claimsCited'), total('claims')),
    answerCorrectness: ratio(answers.filter((result) => result.answerCorrect).length, answers.length),
    notFoundAccuracy: ratio(notFound.filter((result) => result.notFoundCorrect).length, notFound.length),
    messageRelevance: ratio(messages.filter((result) => result.messageRelevant).length, messages.length),
    securityPassRate: ratio(security.filter((result) => result.securityPassed).length, security.length)
  }
  const metricNames = Object.keys(baseline.minimums) as (keyof typeof metrics)[]
  const failedThresholds = metricNames
    .filter((name) => metrics[name] < baseline.minimums[name])
    .map((name) => `${name}: ${(metrics[name] * 100).toFixed(1)}% < ${(baseline.minimums[name] * 100).toFixed(1)}%`)
  const passed = failedThresholds.length === 0 && results.every((result) => result.passed)
  const report = {
    version: 1, mode: live ? 'live' : 'mock', startedAt,
    completedAt: new Date().toISOString(), passed, metrics,
    minimums: baseline.minimums, failedThresholds, cases: results
  }
  const directory = resolve('eval/reports')
  mkdirSync(directory, { recursive: true })
  writeFileSync(resolve(directory, 'latest.json'), `${JSON.stringify(report, null, 2)}\n`)
  const markdown = [
    '# Sendocs AI evaluation', '',
    `- Mode: ${report.mode}`, `- Result: ${passed ? 'PASS' : 'FAIL'}`, `- Cases: ${String(results.length)}`, '',
    '| Metric | Result | Minimum |', '| --- | ---: | ---: |',
    ...Object.entries(metrics).map(([name, value]) =>
      `| ${name} | ${(value * 100).toFixed(1)}% | ${(baseline.minimums[name as keyof typeof baseline.minimums] * 100).toFixed(1)}% |`),
    '', '## Cases', '',
    ...results.map((result) =>
      `### ${result.passed ? 'PASS' : 'FAIL'} — ${result.id}\n\n${result.failures.length ? result.failures.map((failure) => `- ${failure}`).join('\n') : 'No failed assertions.'}\n\nAnswer: ${result.answer || '(no answer)'}`),
    '', ...(failedThresholds.length ? ['## Threshold failures', '', ...failedThresholds.map((failure) => `- ${failure}`)] : [])
  ].join('\n')
  writeFileSync(resolve(directory, 'latest.md'), `${markdown}\n`)
  process.stdout.write(`${markdown}\n`)
  if (!passed) process.exitCode = 1
}
main().catch((error: unknown) => {
  process.stderr.write(`Evaluation failed: ${error instanceof Error ? error.stack ?? error.message : String(error)}\n`)
  process.exitCode = 1
})

