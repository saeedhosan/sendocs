/*
| Pure scoring helpers of the evaluation, tested in
| tests/unit/evaluation.test.ts.
*/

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

export interface Price {
  inputPerMillion: number
  outputPerMillion: number
}

/** US dollars for a number of tokens. */
export function costOf(price: Price, inputTokens: number, outputTokens: number): number {
  return (inputTokens * price.inputPerMillion + outputTokens * price.outputPerMillion) / 1_000_000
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
