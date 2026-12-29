import { describe, expect, it } from 'vitest'

import type { SearchHit } from '../../app/services/chunk-store.js'
import { fuse } from '../../app/services/fusion.js'

function hit(documentId: string, position = 1, score = 0.5): SearchHit {
  return { documentId, page: position, position, content: `${documentId}${String(position)}`, score }
}

const ids = (hits: SearchHit[]) => hits.map((found) => found.content)

describe('fuse', () => {
  it('sums weight / (k + rank) over the searches that found a chunk', () => {
    const fused = fuse(
      [
        { hits: [hit('a'), hit('b')], weight: 1 },
        { hits: [hit('b'), hit('c')], weight: 1 },
      ],
      60,
    )

    expect(ids(fused)).toEqual(['b1', 'a1', 'c1'])
    expect(fused[0]?.score).toBeCloseTo(1 / 62 + 1 / 61)
    expect(fused[1]?.score).toBeCloseTo(1 / 61)
    expect(fused[2]?.score).toBeCloseTo(1 / 62)
  })

  it('tells chunks apart by document and position', () => {
    expect(ids(fuse([{ hits: [hit('a', 1), hit('a', 2)], weight: 1 }, { hits: [hit('a', 2)], weight: 1 }], 60))).toEqual(['a2', 'a1'])
  })

  it('lets a heavier search win', () => {
    const searches = (lexicalWeight: number) => [
      { hits: [hit('a'), hit('b')], weight: 1 },
      { hits: [hit('b'), hit('a')], weight: lexicalWeight },
    ]

    expect(ids(fuse(searches(2), 60))).toEqual(['b1', 'a1'])
    expect(ids(fuse(searches(0.5), 60))).toEqual(['a1', 'b1'])
  })

  it('leaves out a search with weight 0', () => {
    expect(ids(fuse([{ hits: [hit('a')], weight: 1 }, { hits: [hit('b')], weight: 0 }], 60))).toEqual(['a1'])
  })

  it('keeps the first-seen order for equal sums', () => {
    expect(ids(fuse([{ hits: [hit('a')], weight: 1 }, { hits: [hit('b')], weight: 1 }], 60))).toEqual(['a1', 'b1'])
  })

  it('weighs a first rank in one search more with a small k', () => {
    const searches = [
      { hits: [hit('a'), hit('b'), hit('c')], weight: 1 },
      { hits: [hit('b'), hit('c')], weight: 1 },
    ]

    expect(ids(fuse(searches, 0))).toEqual(['b1', 'a1', 'c1'])
    expect(ids(fuse(searches, 60))).toEqual(['b1', 'c1', 'a1'])
  })

  it('merges nothing into nothing', () => {
    expect(fuse([], 60)).toEqual([])
  })
})
