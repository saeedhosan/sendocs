import { describe, expect, it } from 'vitest'

import { consistency, mentions, percentile, regressions, scoreRanking } from '../../../eval/scorer/metrics.js'

describe('evaluation metrics', () => {
  it('scores a perfect ranking as 1', () => {
    expect(scoreRanking([true, true, false], 2, 8)).toEqual({ recall: 1, reciprocalRank: 1, ndcg: 1 })
  })

  it('scores late and missing relevant chunks lower', () => {
    const { recall, reciprocalRank, ndcg } = scoreRanking([false, true], 2, 8)

    expect(recall).toBe(0.5)
    expect(reciprocalRank).toBe(0.5)
    // 1 / log2(3), over the ideal 1 + 1 / log2(3).
    expect(ndcg).toBeCloseTo(0.387, 3)
  })

  it('scores an empty result as 0', () => {
    expect(scoreRanking([], 1, 8)).toEqual({ recall: 0, reciprocalRank: 0, ndcg: 0 })
  })

  it('accepts any wording of a fact, whatever its case and punctuation', () => {
    expect(mentions('The total is $1,250.', ['1250'])).toBe(true)
    expect(mentions('Dogs need written CONSENT.', ['not permitted', 'consent'])).toBe(true)
    expect(mentions('Dogs are fine.', ['not permitted', 'consent'])).toBe(false)
    expect(mentions('Anything', [])).toBe(false)
  })

  it('finds the nearest-rank percentile', () => {
    expect(percentile([30, 10, 20], 0.5)).toBe(20)
    expect(percentile([30, 10, 20], 0.95)).toBe(30)
    expect(percentile([], 0.5)).toBeNull()
  })

  it('tells cases that pass once from cases that pass every time', () => {
    const tries = (id: string, ...outcomes: boolean[]) => outcomes.map((passed) => ({ id, passed }))
    const results = [...tries('steady', true, true), ...tries('shaky', false, true), ...tries('broken', false, false), ...tries('stopped', true)]

    expect(consistency(results, 2)).toEqual({ cases: 3, passAtK: 2 / 3, passHatK: 1 / 3, unstable: [{ id: 'shaky', passed: 1 }] })
    expect(consistency([], 2)).toEqual({ cases: 0, passAtK: 0, passHatK: 0, unstable: [] })
  })

  it('reports only drops larger than the allowed one', () => {
    const previous = { mrr: 1, ndcg: 0.9, recallAtK: 0.95 }

    expect(regressions({ mrr: 0.9, ndcg: 0.95, recallAtK: 0.9, added: 0 }, previous, 0.05)).toEqual(['mrr: 90.0%, down from 100.0%'])
  })
})
