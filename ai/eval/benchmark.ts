import { randomBytes, randomUUID } from 'node:crypto'
import { mkdirSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'

import { loadCases, mockSimilarity, vector } from './dataset.js'

/*
| Compares hybrid retrieval with the vector-only baseline, which is
| AI_RETRIEVAL_MODE=vector. Two parts:
|
| - Quality: every case in cases.json is retrieved in both modes; hit rate,
|   mean reciprocal rank, and empty results for unanswerable questions over
|   several files, overall and per category. By default the mock embedding
|   scores chunks as the case says, so this measures what the code does with
|   given similarities, not a real model. --live embeds with the configured
|   provider instead and can incur provider costs.
| - Latency: one request with --chunks chunks (default 300) of random
|   vectors, searched --runs times (default 50) per mode, with and without
|   pgvector, in the in-memory PGlite database. A server adds network time.
|
| Writes eval/reports/benchmark.json and benchmark.md. Informational only:
| no gate, and not run in CI.
*/

type Mode = 'vector' | 'hybrid'
const modes: Mode[] = ['vector', 'hybrid']
const live = process.argv.includes('--live')
const option = (name: string, fallback: number): number => {
  const value = Number(process.argv.find((argument) => argument.startsWith(`--${name}=`))?.split('=')[1] ?? fallback)

  if (!Number.isInteger(value) || value < 1) throw new Error(`--${name} must be a whole number of at least 1.`)

  return value
}
const chunkCount = option('chunks', 300)
const runs = option('runs', 50)

interface Quality {
  hitRate: number | null
  /** Exact-match cases only: the asked-for identifier's chunk ranks first. */
  exactTop1: number | null
  mrr: number | null
  emptyWhenUnanswerable: number | null
  meanMs: number
}

function percentile(values: number[], share: number): number {
  const sorted = values.toSorted((a, b) => a - b)

  return sorted[Math.min(sorted.length - 1, Math.floor(share * sorted.length))] ?? 0
}
function mean(values: number[]): number {
  return values.length === 0 ? 0 : values.reduce((sum, value) => sum + value, 0) / values.length
}
const percent = (value: number | null) => (value === null ? 'n/a' : `${(value * 100).toFixed(1)}%`)
const ms = (value: number) => `${value.toFixed(1)} ms`
const fixed = (value: number | null) => (value === null ? 'n/a' : value.toFixed(3))

async function main(): Promise<void> {
  // Never connect a benchmark to a developer or production database.
  process.env['AI_DB_CONNECTION'] = 'pglite'
  process.env['AI_DB_PGLITE_DATA_DIR'] = 'memory://'
  // Its in-memory data is thrown away, so a fresh key per run is enough.
  process.env['AI_ENCRYPTION_KEY'] = randomBytes(32).toString('base64')
  const [{ MockEmbeddingModelV4 }, { embedMany }, { models, useModels, configuredIndexVersion }, { replaceChunks }, { indexVersionFor }, { retrieve }, database, configModule, { sql }] =
    await Promise.all([
      import('ai/test'),
      import('ai'),
      import('../app/providers/ai.js'),
      import('../app/services/chunk-store.js'),
      import('../app/support/index-version.js'),
      import('../app/services/retriever.js'),
      import('../app/providers/database.js'),
      import('../config/ai.js'),
      import('drizzle-orm'),
    ])
  const config = configModule.default
  const configured = models()
  const mockName = 'bench/mock-embedding'
  const mockVersion = indexVersionFor(mockName, config.embeddingDims, config.chunks.version)

  /** Embed with the mock: the question gets the unit vector, so a chunk's similarity is its stored score. */
  const useMock = (questionVector: () => number[]) => {
    useModels({
      ...configured,
      embedding: new MockEmbeddingModelV4({
        modelId: 'bench-mock-embedding',
        doEmbed: ({ values }) => Promise.resolve({ embeddings: values.map(() => questionVector()), warnings: [] }),
      }),
      embeddingModelName: mockName,
      embeddingProviderName: 'mock',
      embeddingModelId: 'bench-mock-embedding',
    })
  }

  await database.migrateDatabase()

  const retrieveIn = async (mode: Mode, input: Parameters<typeof retrieve>[0]) => {
    config.retrieval.mode = mode
    const started = performance.now()
    const hits = await retrieve(input)

    return { hits, ms: performance.now() - started }
  }

  try {
    // Quality, case by case.
    const cases = loadCases()
    const rows: { id: string; category: string; mode: Mode; hit: boolean | null; top1: boolean | null; reciprocalRank: number | null; empty: boolean; ms: number }[] = []

    if (live) useModels(configured)
    else useMock(() => vector(1, config.embeddingDims))

    for (const item of cases) {
      const ownerId = randomUUID()
      const requestId = randomUUID()
      const stored = item.chunks.map((chunk) => ({ chunk, documentId: randomUUID() }))
      const embeddings = live
        ? (await embedMany({ model: configured.embedding, values: stored.map(({ chunk }) => chunk.content), providerOptions: configured.embeddingOptions })).embeddings
        : stored.map(({ chunk }) => vector(mockSimilarity(chunk), config.embeddingDims))

      for (const [index, { chunk, documentId }] of stored.entries()) {
        await replaceChunks(
          { ownerId: chunk.owner === 'other' ? randomUUID() : ownerId, requestId },
          documentId,
          1,
          live ? configuredIndexVersion() : mockVersion,
          [{ position: 1, page: chunk.page, content: chunk.content, tokenCount: Math.ceil(chunk.content.length / 4), embedding: embeddings[index] ?? [] }],
        )
      }

      const relevant = new Set<string>(stored.filter(({ chunk }) => chunk.relevant && chunk.owner !== 'other').map(({ documentId }) => documentId))

      for (const mode of modes) {
        const { hits, ms: took } = await retrieveIn(mode, { ownerId, requestId, documentIds: stored.map(({ documentId }) => documentId), question: item.question, history: item.history })
        const rank = hits.findIndex((hit) => relevant.has(hit.documentId) && hit.page === item.expected.sourcePage) + 1

        rows.push({
          id: item.id,
          category: item.category,
          mode,
          hit: item.expected.answerable ? rank > 0 : null,
          top1: item.category === 'exact-match' ? rank === 1 : null,
          reciprocalRank: item.expected.answerable ? (rank > 0 ? 1 / rank : 0) : null,
          empty: !item.expected.answerable && stored.length > 1 ? hits.length === 0 : false,
          ms: took,
        })
      }
    }

    const severalFiles = new Set(cases.filter((item) => item.chunks.length > 1).map((item) => item.id))
    const summarize = (selected: typeof rows): Quality => {
      const answerable = selected.filter((row) => row.hit !== null)
      const unanswerable = selected.filter((row) => row.hit === null && severalFiles.has(row.id))

      const exact = selected.filter((row) => row.top1 !== null)

      return {
        exactTop1: exact.length === 0 ? null : mean(exact.map((row) => (row.top1 ? 1 : 0))),
        hitRate: answerable.length === 0 ? null : mean(answerable.map((row) => (row.hit ? 1 : 0))),
        mrr: answerable.length === 0 ? null : mean(answerable.map((row) => row.reciprocalRank ?? 0)),
        emptyWhenUnanswerable: unanswerable.length === 0 ? null : mean(unanswerable.map((row) => (row.empty ? 1 : 0))),
        meanMs: mean(selected.map((row) => row.ms)),
      }
    }
    const categories = [...new Set(cases.map((item) => item.category))]
    const quality = Object.fromEntries(modes.map((mode) => [mode, summarize(rows.filter((row) => row.mode === mode))])) as Record<Mode, Quality>
    const byCategory = categories.map((category) => ({
      category,
      ...Object.fromEntries(modes.map((mode) => [mode, summarize(rows.filter((row) => row.mode === mode && row.category === category))])),
    })) as ({ category: string } & Record<Mode, Quality>)[]
    const changed = cases
      .map((item) => {
        const [before, after] = modes.map((mode) => rows.find((row) => row.id === item.id && row.mode === mode))

        return { id: item.id, vector: before, hybrid: after }
      })
      .filter(({ vector: before, hybrid: after }) => before?.reciprocalRank !== after?.reciprocalRank || before?.empty !== after?.empty)

    // Latency on one larger request.
    const ownerId = randomUUID()
    const requestId = randomUUID()
    const documentIds = Array.from({ length: 10 }, () => randomUUID())
    const random = () => {
      const values = Array.from({ length: config.embeddingDims }, () => Math.random() - 0.5)
      const length = Math.hypot(...values)

      return values.map((value) => value / length)
    }
    const perDocument = Math.ceil(chunkCount / documentIds.length)

    for (const [documentIndex, documentId] of documentIds.entries()) {
      await replaceChunks({ ownerId, requestId }, documentId, 1, mockVersion, Array.from({ length: perDocument }, (_, index) => {
        const n = documentIndex * perDocument + index

        return {
          position: index + 1,
          page: index + 1,
          content: `Invoice INV-${String(1000 + n)} for order ORD-${String(5000 + n)} was issued on 2026-0${String((n % 9) + 1)}-15. ` +
            `The customer paid $${String(100 + n)} by bank transfer. Payment terms are 30 days, and late fees apply after the due date. `.repeat(4),
          tokenCount: 200,
          embedding: random(),
        }
      }))
    }
    useMock(random)

    const latency: { pgvector: boolean; mode: Mode; p50: number; p95: number; mean: number }[] = []

    for (const pgvector of [false, true]) {
      if (pgvector) await database.db().execute(sql`create extension if not exists vector`)

      for (const mode of modes) {
        const times: number[] = []

        for (let run = 0; run < runs; run++) {
          const question = `What did the customer pay for INV-${String(1000 + ((run * 37) % chunkCount))}?`

          times.push((await retrieveIn(mode, { ownerId, requestId, documentIds, question })).ms)
        }

        latency.push({ pgvector, mode, p50: percentile(times, 0.5), p95: percentile(times, 0.95), mean: mean(times) })
      }
    }

    const report = { version: 1, mode: live ? 'live' : 'mock', completedAt: new Date().toISOString(), chunks: perDocument * documentIds.length, runs, quality, byCategory, changed, latency }
    const qualityRow = (name: string, value: Record<Mode, Quality>) =>
      `| ${name} | ${percent(value.vector.hitRate)} | ${percent(value.hybrid.hitRate)} | ${percent(value.vector.exactTop1)} | ${percent(value.hybrid.exactTop1)} | ${fixed(value.vector.mrr)} | ${fixed(value.hybrid.mrr)} | ${percent(value.vector.emptyWhenUnanswerable)} | ${percent(value.hybrid.emptyWhenUnanswerable)} |`
    const markdown = [
      '# Sendocs retrieval benchmark',
      '',
      `- Mode: ${report.mode}`,
      `- Cases: ${String(cases.length)}`,
      '',
      '## Quality',
      '',
      '| Cases | Hit rate, vector | Hit rate, hybrid | Exact-match top-1, vector | Exact-match top-1, hybrid | MRR, vector | MRR, hybrid | Empty when unanswerable, vector | Empty when unanswerable, hybrid |',
      '| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |',
      qualityRow('All', quality),
      ...byCategory.map((row) => qualityRow(row.category, row)),
      '',
      `Changed by hybrid: ${changed.length === 0 ? 'none' : changed.map((row) => row.id).join(', ')}.`,
      '',
      `## Latency (${String(report.chunks)} chunks in one request, ${String(runs)} runs, in-memory PGlite)`,
      '',
      '| pgvector | Mode | p50 | p95 | Mean |',
      '| --- | --- | ---: | ---: | ---: |',
      ...latency.map((row) => `| ${row.pgvector ? 'on' : 'off'} | ${row.mode} | ${ms(row.p50)} | ${ms(row.p95)} | ${ms(row.mean)} |`),
    ].join('\n')
    const directory = resolve('eval/reports')

    mkdirSync(directory, { recursive: true })
    writeFileSync(resolve(directory, 'benchmark.json'), `${JSON.stringify(report, null, 2)}\n`)
    writeFileSync(resolve(directory, 'benchmark.md'), `${markdown}\n`)
    process.stdout.write(`${markdown}\n`)
  } finally {
    useModels()
    await database.closeDatabase()
  }
}

main().catch((error: unknown) => {
  process.stderr.write(`Benchmark failed: ${error instanceof Error ? (error.stack ?? error.message) : String(error)}\n`)
  process.exitCode = 1
})
