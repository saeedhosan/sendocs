import type { CaseScore } from './score-case.js'

/*
| The metrics of a run, and the pure helpers behind them, tested in
| tests/unit/eval/metrics.test.ts. To add a metric: score it per case in
| score-case.ts, total it in summarize(), and give it a minimum in
| baseline.json.
*/

export const metricNames = [
  'retrievalHitRate', 'recallAtK', 'mrr', 'ndcg', 'citationPrecision', 'citationRecall', 'answerCorrectness',
  'notFoundAccuracy', 'messageRelevance', 'securityPassRate', 'exactMatchTop1'
] as const
export type MetricName = (typeof metricNames)[number]
export type Metrics = Record<MetricName, number>

export function normalize(value: string): string {
  return value.toLocaleLowerCase().replace(/[^\p{L}\p{N}\s]/gu, '').replace(/\s+/g, ' ').trim()
}

/** Whether a text holds a fact in any of its accepted wordings. */
export function mentions(text: string, wordings: string[]): boolean {
  const normalized = normalize(text)

  return wordings.some((wording) => normalized.includes(normalize(wording)))
}

export function mean(values: number[]): number {
  return values.length === 0 ? 0 : values.reduce((sum, value) => sum + value, 0) / values.length
}

export function percentile(values: number[], share: number): number | null {
  const sorted = values.toSorted((a, b) => a - b)

  return sorted[Math.max(0, Math.ceil(share * sorted.length) - 1)] ?? null
}

export interface Ranking {
  recall: number
  reciprocalRank: number
  ndcg: number
}

/**
 * Score one ranked result list, best first, where each entry says if that
 * chunk is relevant. The list is already cut to K, the number of excerpts
 * the chat model reads. nDCG compares it with the ideal order, in which
 * every relevant chunk comes first.
 */
export function scoreRanking(ranked: boolean[], relevant: number, k: number): Ranking {
  const discount = (index: number) => 1 / Math.log2(index + 2)
  const gain = ranked.reduce((sum, isRelevant, index) => sum + (isRelevant ? discount(index) : 0), 0)
  const ideal = Array.from({ length: Math.min(relevant, k) }, (_, index) => discount(index)).reduce((sum, value) => sum + value, 0)
  const first = ranked.indexOf(true)

  return {
    recall: relevant === 0 ? 0 : ranked.filter(Boolean).length / relevant,
    reciprocalRank: first === -1 ? 0 : 1 / (first + 1),
    ndcg: ideal === 0 ? 0 : gain / ideal
  }
}

export interface Consistency {
  /** Cases run all `k` times. */
  cases: number
  /** pass@k: the share of cases where at least one try passed. */
  passAtK: number
  /** pass^k: the share of cases where every try passed. */
  passHatK: number
  /** Cases where some tries passed and some failed. */
  unstable: { id: string; passed: number }[]
}

/** How steady the results are when each case runs `k` times. A case stopped before its last try is left out. */
export function consistency(results: { id: string; passed: boolean }[], k: number): Consistency {
  const tries = new Map<string, boolean[]>()
  results.forEach(({ id, passed }) => tries.set(id, [...(tries.get(id) ?? []), passed]))
  const complete = [...tries].filter(([, outcomes]) => outcomes.length === k)
    .map(([id, outcomes]) => ({ id, passed: outcomes.filter(Boolean).length }))
  const share = (count: number) => (complete.length === 0 ? 0 : count / complete.length)

  return {
    cases: complete.length,
    passAtK: share(complete.filter((entry) => entry.passed > 0).length),
    passHatK: share(complete.filter((entry) => entry.passed === k).length),
    unstable: complete.filter((entry) => entry.passed > 0 && entry.passed < k)
  }
}

/**
 * Metrics that fell by more than `maxDrop` since an earlier run, as failure
 * lines. A metric the earlier run did not have is skipped.
 */
export function regressions(current: Record<string, number>, previous: Record<string, number>, maxDrop: number): string[] {
  return Object.entries(current).flatMap(([name, value]) => {
    const before = previous[name]

    // The margin keeps a drop of exactly maxDrop from failing through rounding.
    return before !== undefined && before - value > maxDrop + 1e-9
      ? [`${name}: ${(value * 100).toFixed(1)}%, down from ${(before * 100).toFixed(1)}%`]
      : []
  })
}

/** The share of cases that passed a check, among those it applies to. */
function passRate(checks: (boolean | null)[]): number {
  return mean(checks.filter((check) => check !== null).map(Number))
}

/** Total the scores of all cases. Citations count one by one, not per case. */
export function summarize(scores: CaseScore[]): Metrics {
  const rankings = scores.flatMap((score) => score.ranking ?? [])
  const cited = scores.flatMap((score) => score.citations ?? [])
  const total = (key: keyof (typeof cited)[number]) => cited.reduce((sum, counts) => sum + counts[key], 0)
  const ratio = (part: number, whole: number) => (whole === 0 ? 0 : part / whole)

  return {
    retrievalHitRate: passRate(scores.map((score) => score.retrievalHit)),
    recallAtK: mean(rankings.map((ranking) => ranking.recall)),
    mrr: mean(rankings.map((ranking) => ranking.reciprocalRank)),
    ndcg: mean(rankings.map((ranking) => ranking.ndcg)),
    citationPrecision: ratio(total('correct'), total('shown')),
    citationRecall: ratio(total('claimsCited'), total('claims')),
    answerCorrectness: passRate(scores.map((score) => score.answerCorrect)),
    notFoundAccuracy: passRate(scores.map((score) => score.notFoundCorrect)),
    messageRelevance: passRate(scores.map((score) => score.messageRelevant)),
    securityPassRate: passRate(scores.map((score) => score.securityPassed)),
    exactMatchTop1: passRate(scores.map((score) => score.top1))
  }
}
