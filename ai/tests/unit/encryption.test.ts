import { describe, expect, it } from 'vitest'

import { parseKey, searchToken } from '../../app/support/encryption.js'

describe('parseKey', () => {
  it('takes 32 bytes of base64, with or without the base64: prefix', () => {
    const value = Buffer.alloc(32, 7).toString('base64')

    expect(parseKey(value)).toHaveLength(32)
    expect(parseKey(`base64:${value}`)).toEqual(parseKey(value))
  })

  it('refuses a key of another length', () => {
    expect(() => parseKey(Buffer.alloc(16).toString('base64'))).toThrow('AI_ENCRYPTION_KEY must be 32 bytes')
    expect(() => parseKey('not a key')).toThrow('AI_ENCRYPTION_KEY must be 32 bytes')
  })
})

describe('searchToken', () => {
  it('is the same for the same owner and word, and differs otherwise', () => {
    expect(searchToken('owner-a', 'rent')).toBe(searchToken('owner-a', 'rent'))
    expect(searchToken('owner-a', 'rent')).not.toBe(searchToken('owner-b', 'rent'))
    expect(searchToken('owner-a', 'rent')).not.toBe(searchToken('owner-a', 'lease'))
    expect(searchToken('owner-a', 'rent')).toMatch(/^[0-9a-f]{32}$/)
  })
})
