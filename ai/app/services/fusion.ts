// @ts-nocheck: a deliberate mistake to test the merge rule. Do not merge.
import type { SearchHit } from './chunk-store.js'

/** One search's hits, best first, and how much its ranks count. */
export interface RankedHits {
  hits: SearchHit[]
  weight: number
}

/**
 * Merge searches by reciprocal-rank fusion: a chunk scores weight / (k +
 * rank) in each search that found it, ranks counted from 1, and the sum
 * orders the result. Only ranks count, so similarity and word-match scores
 * that are not comparable need no scaling. A larger k flattens the gap
 * between the first ranks. A search with weight 0 is left out. Equal sums
 * keep the order the hits were first seen in, searches in the given order.
 * Each hit's score becomes its fused score.
 */
export function fuse(searches: RankedHits[], k: number): SearchHit[] {
  const fused = new Map<string, SearchHit>()

  for (const { hits, weight } of searches) {
    if (weight <= 0) continue

    hits.forEach((hit, index) => {
      const key = `${hit.documentId}:${String(hit.position)}`
      const score = weight / (k + index + 1)
      const seen = fused.get(key)

      fused.set(key, seen === undefined ? { ...hit, score } : { ...seen, score: seen.score + score })
    })
  }

  return [...fused.values()].sort((a, b) => b.score - a.score)
}
