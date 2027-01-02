import { describe, expect, it } from 'vitest'

import { agreement, labelSheet, pickSample, readLabels } from '../../../eval/scorer/labels.js'
import { type Verdict, passes } from '../../../eval/scorer/rubric.js'

const answer = (id: string, text = 'The rent is $900 [1].') => ({ id, attempt: 1, question: 'How much is "rent"?', answer: text, excerpts: [{ page: 1, content: 'Rent: $900,\nmonthly.' }] })
const verdict = (pass: boolean): Verdict => ({ reason: 'r', faithful: pass, honest: true, relevant: true })

describe('AI judge', () => {
  it('passes an answer only when it meets every criterion', () => {
    expect(passes(verdict(true))).toBe(true)
    expect(passes({ ...verdict(true), honest: false })).toBe(false)
  })

  it('samples failed answers first, up to half, and fills up with passed ones', () => {
    const answers = Array.from({ length: 40 }, (_, index) => answer(`case-${String(index)}`))
    const sampleOf = (failures: number) => {
      const verdicts = new Map(answers.map((item, index) => [`${item.id}#1`, verdict(index >= failures)]))
      const sample = pickSample(answers, verdicts, 10)

      return { size: new Set(sample.map((item) => item.id)).size, failed: sample.filter((item) => verdicts.get(`${item.id}#1`)?.faithful === false).length }
    }

    expect(sampleOf(20)).toEqual({ size: 10, failed: 5 })
    expect(sampleOf(2)).toEqual({ size: 10, failed: 2 })
    expect(pickSample(answers, new Map(), 10)).toEqual([])
  })

  it('writes a sheet that reads back with the labels a person filled in', () => {
    const sheet = labelSheet([answer('a'), answer('b'), answer('c')])
    const filled = sheet.replace('"a","1"', '"A","1"').replaceAll(/"",""\n/g, '"Pass",""\n').replace('"Pass",""\n', '" fail ","wrong"\n')

    expect(readLabels(sheet).size).toBe(0)
    expect([...readLabels(`\uFEFF${filled}`)]).toEqual([['A#1', false], ['b#1', true], ['c#1', true]])
    expect(() => readLabels(filled.replace('" fail "', '"maybe"'))).toThrow('must be pass or fail')
    expect(() => readLabels('id;attempt;human\n')).toThrow('no "id" column')
  })

  it('separates mistakes the judge missed from ones it made up', () => {
    const labels = new Map([['a#1', true], ['b#1', false], ['c#1', true], ['gone#1', true]])
    const verdicts = new Map([['a#1', verdict(true)], ['b#1', verdict(true)], ['c#1', verdict(false)]])

    expect(agreement(labels, verdicts)).toEqual({ labels: 3, agreed: 1, missed: ['b#1'], tooStrict: ['c#1'] })
  })
})
