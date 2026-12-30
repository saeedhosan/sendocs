import { createHmac, hkdfSync } from 'node:crypto'

import config from '../../config/encryption.js'
import { ApiError } from './errors.js'

/** Bytes in the master key and in each key derived from it. */
const KEY_BYTES = 32

/** Hex characters kept of each search word's hash: 128 bits. */
const TOKEN_LENGTH = 32

interface Keys {
  search: Buffer
}

let cached: { from: string; keys: Keys } | undefined

/**
 * The 32 bytes of AI_ENCRYPTION_KEY, given in base64 with or without a
 * "base64:" prefix.
 */
export function parseKey(value: string): Buffer {
  const key = Buffer.from(value.replace(/^base64:/, ''), 'base64')

  if (key.length !== KEY_BYTES) {
    throw new Error(`AI_ENCRYPTION_KEY must be ${String(KEY_BYTES)} bytes in base64 (openssl rand -base64 32), got ${String(key.length)} bytes`)
  }

  return key
}

function derive(master: Buffer, use: string): Buffer {
  return Buffer.from(hkdfSync('sha256', master, Buffer.alloc(0), `sendocs-ai ${use} v1`, KEY_BYTES))
}

/**
 * The keys derived from AI_ENCRYPTION_KEY, one per use, so a leak of one
 * never reveals another. Without a key, nothing may be stored or searched.
 */
function keys(): Keys {
  const value = config.key

  if (value === '') {
    throw new ApiError('encryption_not_configured', 'The AI service has no encryption key.', 503)
  }

  if (cached?.from !== value) {
    const master = parseKey(value)
    cached = { from: value, keys: { search: derive(master, 'search') } }
  }

  return cached.keys
}

/**
 * A search word as it is stored and queried: a keyed hash, scoped to one
 * owner, so the database holds no readable word and the same word has a
 * different hash for each owner. Only the same word of the same owner
 * matches.
 */
export function searchToken(ownerId: string, word: string): string {
  return createHmac('sha256', keys().search).update(`${ownerId}\0${word}`).digest('hex').slice(0, TOKEN_LENGTH)
}
