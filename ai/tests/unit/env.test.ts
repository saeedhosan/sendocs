import { afterEach, describe, expect, it, vi } from 'vitest'

import { env } from '../../app/support/env.js'

describe('env', () => {
  afterEach(() => {
    vi.unstubAllEnvs()
  })

  it('returns the default when the key is unset or empty', () => {
    vi.stubEnv('TEST_VALUE', '')

    expect(env('TEST_VALUE', 'fallback')).toBe('fallback')
    expect(env('TEST_MISSING', 3001)).toBe(3001)
    expect(env('TEST_MISSING', false)).toBe(false)
  })

  it('returns strings as they are', () => {
    vi.stubEnv('TEST_VALUE', 'local')

    expect(env('TEST_VALUE', 'production')).toBe('local')
  })

  it.each([
    ['true', true],
    ['1', true],
    ['FALSE', false],
    ['0', false],
  ])('casts "%s" to %s for a boolean default', (value, expected) => {
    vi.stubEnv('TEST_VALUE', value)

    expect(env('TEST_VALUE', false)).toBe(expected)
  })

  it('casts numbers for a number default', () => {
    vi.stubEnv('TEST_VALUE', '4000')

    expect(env('TEST_VALUE', 3001)).toBe(4000)
  })

  it('rejects values that do not match the default type', () => {
    vi.stubEnv('TEST_VALUE', 'abc')

    expect(() => env('TEST_VALUE', 3001)).toThrow('TEST_VALUE')
    expect(() => env('TEST_VALUE', false)).toThrow('TEST_VALUE')
  })
})
