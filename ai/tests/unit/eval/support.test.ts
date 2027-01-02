import { describe, expect, it } from 'vitest'

import { costOf } from '../../../eval/support/cost.js'
import { requireKeys } from '../../../eval/support/environment.js'
import { pauseAfter, useFreeModels } from '../../../eval/support/free.js'

describe('evaluation cost', () => {
  it('prices tokens per million', () => {
    expect(costOf({ inputPerMillion: 0.1, outputPerMillion: 0.5 }, 1_000_000, 200_000)).toBeCloseTo(0.2)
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

describe('provider keys', () => {
  it('names every missing key once', () => {
    expect(() => { requireKeys({ GEMINI_API_KEY: '' }, 'openai', 'gemini', 'openai') }).toThrow('Set OPENAI_API_KEY and GEMINI_API_KEY,')
  })

  it('accepts a set key, and Ollama without one', () => {
    expect(() => { requireKeys({ GEMINI_API_KEY: 'key' }, 'gemini', 'ollama') }).not.toThrow()
  })
})
