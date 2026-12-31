import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import config from '../../config/ai.js'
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

describe('searchTexts with contextual replies', () => {
  beforeEach(() => {
    config.answer.contextual = true
  })

  afterEach(() => {
    config.answer.contextual = false
  })

  it('keeps the topic when an unclear question is repeated', () => {
    const history = [turn('Rent in May?'), turn('what?'), turn('What??'), turn('what')]

    expect(searchTexts('What?', history)).toEqual(['What?', 'Rent in May?\nWhat?'])
  })

  it('tells questions apart in scripts that use combining marks', () => {
    expect(searchTexts('কি', [turn('কে')])).toEqual(['কি', 'কে\nকি'])
  })

  it('searches with the last reply only when it asked something back', () => {
    const asked = { question: 'How much?', answer: 'The rent or the late fee?' }

    expect(searchTexts('the second one', [asked])).toEqual([
      'the second one',
      'How much?\nthe second one',
      'The rent or the late fee?\nthe second one',
    ])
    expect(searchTexts('Why?', [asked, turn('Rent?')])).toEqual(['Why?', 'How much?\nRent?\nWhy?'])
  })
})
