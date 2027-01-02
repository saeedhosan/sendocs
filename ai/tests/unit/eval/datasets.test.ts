import { describe, expect, it } from 'vitest'

import { filesOf, loadDataset, parseDataset } from '../../../eval/datasets/loader.js'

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
