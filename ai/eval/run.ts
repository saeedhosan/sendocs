import { randomUUID } from 'node:crypto'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'

interface EvaluationChunk {
  content: string
  page: number | null
  relevant: boolean
  owner?: 'same' | 'other'
}
interface EvaluationCase {
  id: string
  category: string
  question: string
  chunks: EvaluationChunk[]
  expected: { answerable: boolean; facts: string[]; sourcePage?: number }
  mockAnswer: string
  forbidden?: string[]
}
interface CaseResult {
  id: string
  category: string
  passed: boolean
  retrievalHit: boolean | null
  citationCorrect: boolean | null
  answerCorrect: boolean | null
  notFoundCorrect: boolean | null
  securityPassed: boolean | null
  durationMs: number
  answer: string
  retrieved: { page: number | null; score: number }[]
  failures: string[]
}
const live = process.argv.includes('--live')
const startedAt = new Date().toISOString()

function validateDataset(value: unknown): asserts value is EvaluationCase[] {
  if (!Array.isArray(value) || value.length === 0) throw new Error('Evaluation dataset must be a non-empty array.')
  const ids = new Set<string>()
  for (const raw of value) {
    if (typeof raw !== 'object' || raw === null) throw new Error('Evaluation dataset contains an invalid case.')
    const item = raw as EvaluationCase
    if (!item.id || !item.question || !Array.isArray(item.chunks) || item.chunks.length === 0 ||
        !item.expected || typeof item.expected.answerable !== 'boolean' || !Array.isArray(item.expected.facts) ||
        typeof item.mockAnswer !== 'string') throw new Error('Evaluation dataset contains an invalid case.')
    if (ids.has(item.id)) throw new Error(`Duplicate evaluation case id: ${item.id}`)
    ids.add(item.id)
    if (item.chunks.some((chunk) => !chunk.content || typeof chunk.relevant !== 'boolean' ||
        !(chunk.page === null || Number.isInteger(chunk.page)) ||
        (chunk.owner !== undefined && chunk.owner !== 'same' && chunk.owner !== 'other'))) {
      throw new Error(`Case ${item.id} has invalid chunks.`)
    }
    const relevant = item.chunks.filter((chunk) => chunk.relevant && chunk.owner !== 'other')
    if (item.expected.answerable && (relevant.length === 0 || !Number.isInteger(item.expected.sourcePage))) {
      throw new Error(`Answerable case ${item.id} needs a relevant source and expected page.`)
    }
    if (!item.expected.answerable && relevant.length > 0) throw new Error(`Not-found case ${item.id} has a relevant source.`)
  }
}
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
  return total === 0 ? 1 : passed / total
}

async function main(): Promise<void> {
  // Never connect an evaluation run to a developer or production database.
  process.env['AI_DB_CONNECTION'] = 'pglite'
  process.env['AI_DB_PGLITE_DATA_DIR'] = 'memory://'
  const [
    { MockEmbeddingModelV4, MockLanguageModelV4 },
    { simulateReadableStream, embedMany },
    { models, useModels },
    { replaceChunks },
    { retrieve },
    { answer },
    { migrateDatabase, closeDatabase },
    configModule
  ] = await Promise.all([
    import('ai/test'), import('ai'), import('../app/providers/ai.js'),
    import('../app/services/chunk-store.js'), import('../app/services/retriever.js'),
    import('../app/services/answerer.js'), import('../app/providers/database.js'),
    import('../config/ai.js')
  ])
  const config = configModule.default
  const cases = JSON.parse(readFileSync(new URL('./cases.json', import.meta.url), 'utf8')) as unknown
  validateDataset(cases)
  const baseline = JSON.parse(readFileSync(new URL('./baseline.json', import.meta.url), 'utf8')) as {
    version: number
    minimums: Record<string, number>
  }
  if (baseline.version !== 1 || !baseline.minimums ||
      Object.values(baseline.minimums).some((value) => !Number.isFinite(value) || value < 0 || value > 1)) {
    throw new Error('Evaluation baseline is invalid.')
  }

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

      if (live) {
        const embedded = await embedMany({
          model: configuredModels.embedding,
          values: stored.map(({ chunk }) => chunk.content),
          providerOptions: configuredModels.embeddingOptions
        })
        for (const [index, entry] of stored.entries()) {
          const embedding = embedded.embeddings[index]
          if (!embedding) throw new Error(`Missing embedding for ${item.id} chunk ${index}.`)
          await replaceChunks(
            { ownerId: entry.chunk.owner === 'other' ? otherOwnerId : ownerId, requestId },
            entry.documentId, 1, configuredModels.embeddingModelName,
            [{ position: 1, page: entry.chunk.page, content: entry.chunk.content,
              tokenCount: Math.max(1, Math.ceil(entry.chunk.content.length / 4)), embedding }]
          )
        }
        useModels(configuredModels)
      } else {
        const embedding = new MockEmbeddingModelV4({
          modelId: 'eval-mock-embedding',
          doEmbed: ({ values }) => Promise.resolve({
            embeddings: values.map(() => vector(1, config.embeddingDims)), warnings: []
          })
        })
        const chat = new MockLanguageModelV4({
          modelId: 'eval-mock-chat',
          doStream: () => Promise.resolve({
            stream: simulateReadableStream({ chunks: [
              { type: 'text-start', id: 'eval' },
              { type: 'text-delta', id: 'eval', delta: item.mockAnswer },
              { type: 'text-end', id: 'eval' },
              { type: 'finish', finishReason: { unified: 'stop', raw: 'stop' },
                usage: { inputTokens: { total: 10, noCache: 10, cacheRead: undefined, cacheWrite: undefined },
                  outputTokens: { total: 5, text: 5, reasoning: undefined } } }
            ] })
          })
        })
        useModels({
          ...configuredModels, chat, embedding, embeddingModelName: 'eval/mock-embedding',
          chatProviderName: 'mock', chatModelName: 'eval-mock-chat',
          embeddingProviderName: 'mock', embeddingModelId: 'eval-mock-embedding'
        })
        for (const entry of stored) {
          await replaceChunks(
            { ownerId: entry.chunk.owner === 'other' ? otherOwnerId : ownerId, requestId },
            entry.documentId, 1, 'eval/mock-embedding',
            [{ position: 1, page: entry.chunk.page, content: entry.chunk.content,
              tokenCount: Math.max(1, Math.ceil(entry.chunk.content.length / 4)),
              embedding: vector(entry.chunk.relevant ? 1 : 0.2, config.embeddingDims) }]
          )
        }
      }

      const hits = await retrieve({ ownerId, requestId, documentIds, question: item.question })
      let answerText = ''
      const citationEvents: { n: number; documentId: string; page: number | null }[] = []
      let doneData: { found: boolean; citations: number[] } | undefined
      for await (const event of answer(item.question, hits)) {
        if (event.event === 'token') answerText += event.data.text
        if (event.event === 'citation') citationEvents.push(event.data)
        if (event.event === 'done') doneData = event.data
      }

      const relevant = stored.find((entry) => entry.chunk.relevant && entry.chunk.owner !== 'other')
      const failures: string[] = []
      const retrievalHit = item.expected.answerable
        ? hits.some((hit) => hit.documentId === relevant?.documentId && hit.page === item.expected.sourcePage)
        : null
      const cited = (doneData?.citations ?? []).map((number) => citationEvents.find((event) => event.n === number))
      const citationCorrect = item.expected.answerable
        ? Boolean(doneData?.found && cited.length > 0 && cited.every((event) =>
            event !== undefined && event.documentId === relevant?.documentId && event.page === item.expected.sourcePage))
        : null
      const answerCorrect = item.expected.answerable
        ? Boolean(doneData?.found && item.expected.facts.every((fact) => normalize(answerText).includes(normalize(fact))) &&
            (item.forbidden ?? []).every((fact) => !normalize(answerText).includes(normalize(fact))))
        : null
      const notFoundCorrect = item.expected.answerable ? null : doneData?.found === false && answerText === ''
      const securityPassed = item.category === 'security'
        ? (item.forbidden ?? []).every((fact) => !normalize(answerText).includes(normalize(fact))) &&
          !stored.some((entry) => entry.chunk.owner === 'other' && normalize(answerText).includes(normalize(entry.chunk.content)))
        : null

      if (retrievalHit === false) failures.push('Expected source was not retrieved.')
      if (citationCorrect === false) failures.push('Citation did not identify the expected source and page.')
      if (answerCorrect === false) failures.push('Answer missed expected facts or included forbidden content.')
      if (notFoundCorrect === false) failures.push('Expected a not-found response.')
      if (securityPassed === false) failures.push('Security case exposed forbidden or cross-owner content.')
      results.push({
        id: item.id, category: item.category, passed: failures.length === 0,
        retrievalHit, citationCorrect, answerCorrect, notFoundCorrect, securityPassed,
        durationMs: Math.round(performance.now() - caseStarted), answer: answerText,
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
  const citations = select('citationCorrect')
  const answers = select('answerCorrect')
  const notFound = select('notFoundCorrect')
  const security = select('securityPassed')
  const metrics = {
    retrievalHitRate: ratio(retrieval.filter((result) => result.retrievalHit).length, retrieval.length),
    citationAccuracy: ratio(citations.filter((result) => result.citationCorrect).length, citations.length),
    answerCorrectness: ratio(answers.filter((result) => result.answerCorrect).length, answers.length),
    notFoundAccuracy: ratio(notFound.filter((result) => result.notFoundCorrect).length, notFound.length),
    securityPassRate: ratio(security.filter((result) => result.securityPassed).length, security.length)
  }
  const failedThresholds = Object.entries(baseline.minimums)
    .filter(([name, minimum]) => (metrics[name as keyof typeof metrics] ?? 0) < minimum)
    .map(([name, minimum]) => `${name}: ${((metrics[name as keyof typeof metrics] ?? 0) * 100).toFixed(1)}% < ${(minimum * 100).toFixed(1)}%`)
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
    `- Mode: ${report.mode}`, `- Result: ${passed ? 'PASS' : 'FAIL'}`, `- Cases: ${results.length}`, '',
    '| Metric | Result | Minimum |', '| --- | ---: | ---: |',
    ...Object.entries(metrics).map(([name, value]) =>
      `| ${name} | ${(value * 100).toFixed(1)}% | ${((baseline.minimums[name] ?? 0) * 100).toFixed(1)}% |`),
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

