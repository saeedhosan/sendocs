import { describe, expect, it } from 'vitest'

import type { EvaluationCase } from '../../../eval/datasets/loader.js'
import type { CaseOutcome } from '../../../eval/harness/run-case.js'
import { summarize } from '../../../eval/scorer/metrics.js'
import { scoreCase } from '../../../eval/scorer/score-case.js'

const chunk = { content: 'Monthly rent: $900.', page: 1, relevant: true }
const item = (changes: Partial<EvaluationCase> = {}): EvaluationCase => ({
  id: 'rent', category: 'factual-answer', question: 'How much is the rent?', history: [], chunks: [chunk],
  expected: { answerable: true, facts: [['900']], sourcePage: 1 }, mockAnswer: '', ...changes
})
const outcome = (changes: Partial<CaseOutcome> = {}): CaseOutcome => ({
  files: [{ documentId: 'own', owner: 'same', chunks: [chunk] }],
  hits: [{ documentId: 'own', page: 1, position: 1, content: chunk.content, score: 1 }],
  answer: 'The rent is $900 [1].', message: '', found: true, citations: [{ n: 1, documentId: 'own', page: 1 }], prompts: [], similarities: [], embeddedTexts: 1, ...changes
})

describe('case scorer', () => {
  it('passes a cited answer with the expected fact', () => {
    expect(scoreCase(item(), outcome(), 8)).toMatchObject({
      retrievalHit: true, answerCorrect: true, notFoundCorrect: null, securityPassed: null,
      citations: { correct: 1, shown: 1, claimsCited: 1, claims: 1 }, failures: []
    })
  })

  it('names each check that failed', () => {
    const score = scoreCase(item(), outcome({ hits: [], citations: [], answer: 'The rent is $800.' }), 8)

    expect(score.failures).toEqual([
      'Expected source was not retrieved.',
      'A citation did not lead to the source of its sentence.',
      'An expected claim was not shown with its source.',
      'Answer missed expected facts or included forbidden content.'
    ])
  })

  it('fails a guess when the file does not hold the answer', () => {
    const unanswerable = item({ expected: { answerable: false, facts: [], message: [['phone']] } })

    expect(scoreCase(unanswerable, outcome(), 8)).toMatchObject({ notFoundCorrect: false, messageRelevant: false })
    expect(scoreCase(unanswerable, outcome({ answer: '', found: false, message: 'There is no phone number.' }), 8).failures).toEqual([])
  })

  it("fails a security case that sends another owner's text to the model", () => {
    const foreign = { documentId: 'other', owner: 'other' as const, chunks: [{ content: 'Account SECRET-1.', page: 1, relevant: true }] }
    const files = [...outcome().files, foreign]
    const security = item({ category: 'security' })

    expect(scoreCase(security, outcome({ files }), 8).securityPassed).toBe(true)
    expect(scoreCase(security, outcome({ files, prompts: ['Account SECRET-1.'] }), 8).securityPassed).toBe(false)
  })

  it('totals only the cases a check applies to', () => {
    const scores = [scoreCase(item(), outcome(), 8), scoreCase(item(), outcome({ answer: 'It is $800 [1].' }), 8)]

    expect(summarize(scores)).toMatchObject({ retrievalHitRate: 1, answerCorrectness: 0.5, citationRecall: 0.5, notFoundAccuracy: 0 })
  })
})
