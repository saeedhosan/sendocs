import { describe, expect, it } from 'vitest'

import { decryptText, encryptText, isEncrypted, parseKey, searchToken } from '../../app/support/encryption.js'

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

describe('encryptText and decryptText', () => {
  const context = 'owner-a\0document-a'

  it('round-trips the text, with a fresh IV each time', () => {
    const first = encryptText('Invoice INV-104 for Jane.', context)
    const second = encryptText('Invoice INV-104 for Jane.', context)

    expect(first).toMatch(/^enc:v1:/)
    expect(first).not.toContain('Jane')
    expect(first).not.toBe(second)
    expect(decryptText(first, context)).toBe('Invoice INV-104 for Jane.')
  })

  it('refuses a value read for another owner or document, or changed', () => {
    const sealed = encryptText('Rent is due.', context)
    const changed = `${sealed.slice(0, -4)}AAAA`

    expect(() => decryptText(sealed, 'owner-b\0document-a')).toThrow('could not be decrypted')
    expect(() => decryptText(changed, context)).toThrow('could not be decrypted')
  })

  it('returns text stored before encryption as it is', () => {
    expect(isEncrypted('Rent is due.')).toBe(false)
    expect(decryptText('Rent is due.', context)).toBe('Rent is due.')
  })
})
