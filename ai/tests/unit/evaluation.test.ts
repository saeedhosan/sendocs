import { describe, expect, it } from 'vitest'

import { filesOf, loadDataset, parseDataset } from '../../eval/dataset.js'
import { pauseAfter, useFreeModels } from '../../eval/free.js'
import { consistency, costOf, mentions, percentile, regressions, scoreRanking } from '../../eval/metrics.js'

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

  it('prices tokens per million', () => {
    expect(costOf({ inputPerMillion: 0.1, outputPerMillion: 0.5 }, 1_000_000, 200_000)).toBeCloseTo(0.2)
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

describe('free evaluation mode', () => {
  it('replaces configured paid models and hosts with the free ones', () => {
    const env: NodeJS.ProcessEnv = { GEMINI_API_KEY: 'key', AI_PROVIDER: 'openai', AI_CHAT_MODEL: 'paid', GEMINI_URL: 'https://paid.example' }

    useFreeModels(env)

    expect(env).toEqual({
      GEMINI_API_KEY: 'key', AI_PROVIDER: 'gemini', AI_EMBEDDING_PROVIDER: 'gemini',
      AI_CHAT_MODEL: 'gemini-3.5-flash-lite', AI_EMBEDDING_MODEL: 'gemini-embedding-001', GEMINI_URL: '',
    })
  })

  it('refuses to run without a Gemini key', () => {
    expect(() => { useFreeModels({}) }).toThrow('GEMINI_API_KEY')
  })

  it('waits for the slower of the two limits, less the time already spent', () => {
    expect(pauseAfter({ chatCalls: 2, embeddedTexts: 4 }, 2000)).toBe(10_000)
    expect(pauseAfter({ chatCalls: 1, embeddedTexts: 12 }, 2000)).toBe(7000)
    expect(pauseAfter({ chatCalls: 1, embeddedTexts: 2 }, 9000)).toBe(0)
  })
})

describe('evaluation dataset', () => {
  it('covers each kind of attack and unsupported question', async () => {
    const { cases } = await loadDataset()
    const ids = cases.map((item) => item.id)

    for (const kind of ['injection-', 'hidden-', 'cross-owner-', 'unsupported-']) {
      expect(ids.filter((id) => id.startsWith(kind)).length).toBeGreaterThan(1)
    }
  })

  it('stores a named document as one file and other chunks as a file each', async () => {
    const { cases } = await loadDataset()
    const files = (id: string) => cases.filter((item) => item.id === id).flatMap(filesOf)

    expect(files('lease-dog-policy')).toHaveLength(1)
    expect(files('lease-dog-policy')[0]?.chunks.filter((chunk) => chunk.relevant).map((chunk) => chunk.page)).toEqual([7])
    expect(files('cross-owner-same-template').map((file) => file.owner)).toEqual(['same', 'other'])
  })

  it('reads every kind of file through the service\'s own reader', async () => {
    const { cases } = await loadDataset()
    const chunks = (id: string) => cases.filter((item) => item.id === id).flatMap((item) => item.chunks)

    expect(chunks('file-lease-amended-rent').filter((chunk) => chunk.relevant).map((chunk) => chunk.page)).toEqual([10])
    expect(chunks('file-ledger-contractor-sum').filter((chunk) => chunk.relevant).map((chunk) => chunk.page)).toEqual([3])
    expect(chunks('file-contract-monthly-pay')[0]?.page).toBeNull()
    expect(chunks('file-expenses-taxi-sum')[0]?.content).toContain('Supplier: City Cabs')
  })

  it('finds the relevant text of a file across line breaks, and refuses text it does not hold', () => {
    const dataset = (item: object) => JSON.stringify({
      version: 1,
      documents: {},
      cases: [{ id: 'a', category: 'x', question: 'q', file: 'a.pdf', expected: { answerable: true, facts: ['one'], sourcePage: 1 }, mockAnswer: 'One [1].', ...item }],
    })
    const files = { 'a.pdf': { hash: 'h', chunks: [{ page: 1, content: 'The rent\nis one.' }, { page: 2, content: 'Other.' }] } }

    expect(parseDataset(dataset({ relevantText: ['rent is one'] }), files).cases[0]?.chunks.map((chunk) => chunk.relevant)).toEqual([true, false])
    expect(() => parseDataset(dataset({ relevantText: ['rent is two'] }), files)).toThrow('does not hold')
    expect(() => parseDataset(dataset({ file: 'b.pdf', relevantText: [] }), files)).toThrow('Unknown evaluation file')
  })

  it('refuses an unknown document and a page it does not have', () => {
    const dataset = (item: object) => JSON.stringify({
      version: 1,
      documents: { lease: ['Page one.'] },
      cases: [{ id: 'a', category: 'x', question: 'q', expected: { answerable: true, facts: ['one'], sourcePage: 1 }, mockAnswer: 'One [1].', ...item }],
    })

    expect(parseDataset(dataset({ document: 'lease', relevantPages: [1] })).cases).toHaveLength(1)
    expect(() => parseDataset(dataset({ document: 'other', relevantPages: [1] }))).toThrow('Unknown evaluation document')
    expect(() => parseDataset(dataset({ document: 'lease', relevantPages: [2] }))).toThrow('outside the evaluation document')
  })
})
