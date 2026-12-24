import { describe, expect, it } from 'vitest'

import { recentTurns, searchTexts } from '../../app/services/conversation.js'

const turn = (question: string, words = 1) => ({ question, answer: 'word '.repeat(words).trim() })

describe('recentTurns', () => {
  it('keeps the whole conversation while it fits', () => {
    const history = [turn('One'), turn('Two')]

    expect(recentTurns(history, 100)).toEqual(history)
    expect(recentTurns([], 100)).toEqual([])
  })

  it('drops the oldest turns first, and never a newer one before them', () => {
    const history = [turn('One'), turn('Two', 50), turn('Three'), turn('Four')]

    expect(recentTurns(history, 20).map(({ question }) => question)).toEqual(['Three', 'Four'])
  })
})

describe('searchTexts', () => {
  it('adds the latest earlier questions only when there are any', () => {
    expect(searchTexts('Why?')).toEqual(['Why?'])
    expect(searchTexts('Why?', [turn('A'), turn('B'), turn('C')])).toEqual(['Why?', 'B\nC\nWhy?'])
  })
})
