import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { z } from 'zod'

import { buildPrompt, guidePrompt, systemPrompt } from '../../app/services/answerer.js'
import config from '../../config/ai.js'
import type { Dataset } from '../datasets/loader.js'
import { type MetricName, type Metrics, consistency, metricNames, percentile, regressions, summarize } from '../scorer/metrics.js'
import type { CaseScore } from '../scorer/score-case.js'
import { percent, runName, writeReport } from '../support/reports.js'
import type { Usage } from './usage.js'

/** A scored case as the report keeps it. The AI judge (judge.ts) reads it too. */
export interface CaseResult extends CaseScore {
  id: string
  /** Which of the --repeat tries this is, from 1. */
  attempt: number
  category: string
  question: string
  history: { question: string; answer: string }[]
  passed: boolean
  durationMs: number
  answer: string
  /** The excerpts the chat model read, best first. */
  retrieved: { page: number | null; score: number; content: string }[]
  /** Over several files: the closest relevant and other chunk, to tune AI_MIN_SIMILARITY. Null when there is none. */
  closest: { relevant: number | null; other: number | null } | null
}

type Mode = 'mock' | 'live'
const previousReportSchema = z.object({
  version: z.literal(2),
  mode: z.enum(['mock', 'live']),
  startedAt: z.string(),
  stoppedEarly: z.string().nullable(),
  dataset: z.object({ hash: z.string() }),
  metrics: z.record(z.string(), z.number())
})
type PreviousReport = z.infer<typeof previousReportSchema>

/** The report named by --compare, which must be of a complete run of the same mode and dataset. */
export function loadPreviousReport(path: string, mode: Mode, datasetHash: string): PreviousReport {
  const previous = previousReportSchema.parse(JSON.parse(readFileSync(path, 'utf8')))
  if (previous.mode !== mode || previous.dataset.hash !== datasetHash) throw new Error('--compare needs a report of the same mode and dataset.')
  if (previous.stoppedEarly) throw new Error('--compare needs a report of a complete run.')

  return previous
}

export interface EvaluationRun {
  mode: Mode
  free: boolean
  startedAt: string
  /** Why the run ended before its last case, or null. */
  stoppedEarly: string | null
  dataset: Dataset
  repeat: number
  results: CaseResult[]
  usage: Usage
  maxCost: number
  minimums: Metrics
  maxDrop: number
  previous: PreviousReport | undefined
  chatModel: string
  embeddingModel: string
  /** The versions behind the chat model's name, as the provider reports them. */
  servedChatModels: string[]
}

function buildReport(run: EvaluationRun) {
  const { mode, results, repeat, previous, usage, minimums } = run
  const metrics = summarize(results)
  const failedThresholds = metricNames
    .filter((name) => metrics[name] < minimums[name])
    .map((name) => `${name}: ${percent(metrics[name])} < ${percent(minimums[name])}`)
  const failedComparison = previous ? regressions(metrics, previous.metrics, run.maxDrop) : []
  const answers = usage.events.filter((event) => event.kind === 'answer' && event.status !== 'failed')
  const latencies = answers.map((event) => event.latencyMs)
  const firstTokens = answers.flatMap((event) => event.firstTokenMs ?? [])

  return {
    version: 2, mode, startedAt: run.startedAt, completedAt: new Date().toISOString(),
    // Mock runs are deterministic, so every case must pass. Real models vary, so only the rates count.
    passed: run.stoppedEarly === null && failedThresholds.length === 0 && failedComparison.length === 0 &&
      (mode === 'live' || results.every((result) => result.passed)),
    stoppedEarly: run.stoppedEarly,
    dataset: { version: run.dataset.version, hash: run.dataset.hash, cases: run.dataset.cases.length },
    config: {
      chatModel: run.chatModel, embeddingModel: run.embeddingModel, servedChatModels: run.servedChatModels,
      // Changes whenever the instructions or the shape of the prompt do.
      promptHash: createHash('sha256').update([systemPrompt, guidePrompt,
        buildPrompt('question', [{ documentId: 'document', page: 1, position: 1, content: 'content', score: 1 }], [{ question: 'earlier', answer: 'answer' }])
      ].join('\n')).digest('hex').slice(0, 12),
      embeddingDims: config.embeddingDims, chunksVersion: config.chunks.version, retrieval: config.retrieval, answer: config.answer
    },
    freeMode: run.free,
    usage: { costLimitUsd: mode === 'live' ? run.maxCost : null, costUsd: usage.costUsd, models: usage.byModel },
    latencyMs: {
      answerP50: percentile(latencies, 0.5), answerP95: percentile(latencies, 0.95),
      firstTokenP50: percentile(firstTokens, 0.5), firstTokenP95: percentile(firstTokens, 0.95)
    },
    metrics, minimums, failedThresholds,
    repeat, consistency: repeat > 1 ? consistency(results, repeat) : null,
    comparedWith: previous ? { startedAt: previous.startedAt, metrics: previous.metrics, maxDrop: run.maxDrop, failed: failedComparison } : null,
    cases: results
  }
}
type Report = ReturnType<typeof buildReport>

function toMarkdown(report: Report): string {
  const { metrics, minimums, repeat, consistency: steadiness, comparedWith, usage, latencyMs, cases } = report
  const ms = (value: number | null) => (value === null ? 'n/a' : `${String(value)} ms`)
  const section = (title: string, lines: string[]) => (lines.length === 0 ? [] : ['', `## ${title}`, '', ...lines.map((line) => `- ${line}`)])
  const change = (name: MetricName) => {
    const before = comparedWith?.metrics[name]

    return before === undefined ? 'n/a' : `${metrics[name] >= before ? '+' : ''}${((metrics[name] - before) * 100).toFixed(1)}`
  }

  return [
    '# Sendocs AI evaluation', '',
    `- Mode: ${report.mode}`, `- Result: ${report.passed ? 'PASS' : 'FAIL'}`,
    ...(report.stoppedEarly === null ? [] : [`- Stopped early: ${report.stoppedEarly}`]),
    `- ${repeat > 1 ? 'Runs' : 'Cases'}: ${String(cases.length)} of ${String(report.dataset.cases * repeat)}, ${String(cases.filter((result) => result.passed).length)} passed`,
    `- Dataset: version ${String(report.dataset.version)} (${report.dataset.hash})`, `- Prompt: ${report.config.promptHash}`,
    ...(steadiness ? [
      `- Passed at least once (pass@${String(repeat)}): ${percent(steadiness.passAtK)} of ${String(steadiness.cases)} cases`,
      `- Passed every time (pass^${String(repeat)}): ${percent(steadiness.passHatK)} of ${String(steadiness.cases)} cases`
    ] : []),
    ...(report.mode === 'live' ? [
      `- Chat model: ${report.config.chatModel} (served as ${report.config.servedChatModels.join(', ') || 'unknown'})`,
      `- Embedding model: ${report.config.embeddingModel}`,
      report.freeMode
        ? `- Cost: free if the key's Google project has no billing account; otherwise about $${usage.costUsd.toFixed(4)}`
        : `- Estimated cost: $${usage.costUsd.toFixed(4)} of at most $${String(usage.costLimitUsd)}`,
      `- Answer latency: p50 ${ms(latencyMs.answerP50)}, p95 ${ms(latencyMs.answerP95)}`,
      `- First token: p50 ${ms(latencyMs.firstTokenP50)}, p95 ${ms(latencyMs.firstTokenP95)}`,
      '', '| Model | Calls | Input tokens | Output tokens | Cost |', '| --- | ---: | ---: | ---: | ---: |',
      ...usage.models.map((entry) =>
        `| ${entry.model} | ${String(entry.calls)} | ${String(entry.inputTokens)} | ${String(entry.outputTokens)} | $${entry.costUsd.toFixed(4)} |`)
    ] : []),
    '', `| Metric (K = ${String(report.config.retrieval.limit)}) | Result | Minimum |${comparedWith ? ' Change, points |' : ''}`,
    `| --- | ---: | ---: |${comparedWith ? ' ---: |' : ''}`,
    ...metricNames.map((name) => `| ${name} | ${percent(metrics[name])} | ${percent(minimums[name])} |${comparedWith ? ` ${change(name)} |` : ''}`),
    ...section('Threshold failures', report.failedThresholds),
    ...section(`Regressions since ${comparedWith?.startedAt ?? ''}`, comparedWith?.failed ?? []),
    ...section('Unstable cases', (steadiness?.unstable ?? []).map((entry) => `${entry.id}: passed ${String(entry.passed)} of ${String(repeat)}`)),
    ...section(`Closest matches over several files (search drops those below ${String(report.config.retrieval.minSimilarity)})`, cases.flatMap(({ id, attempt, closest }) =>
      closest && attempt === 1 ? [`${id}: relevant ${closest.relevant?.toFixed(3) ?? 'none'}, other ${closest.other?.toFixed(3) ?? 'none'}`] : [])),
    '', '## Cases', '',
    ...cases.map((result) =>
      `### ${result.passed ? 'PASS' : 'FAIL'} — ${result.id}${repeat > 1 ? ` (${String(result.attempt)} of ${String(repeat)})` : ''}\n\n${result.failures.length ? result.failures.map((failure) => `- ${failure}`).join('\n') : 'No failed assertions.'}\n\nAnswer: ${result.answer || '(no answer)'}\n`)
  ].join('\n')
}

/** Write and print the report. Live runs also keep a dated copy. */
export function saveReport(run: EvaluationRun): boolean {
  const report = buildReport(run)
  const markdown = toMarkdown(report)
  for (const name of ['latest', ...(run.mode === 'live' ? [`live-${runName(run.startedAt)}`] : [])]) writeReport(name, report, markdown)
  process.stdout.write(`${markdown}\n`)

  return report.passed
}
