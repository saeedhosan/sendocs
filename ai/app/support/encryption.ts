import { createCipheriv, createDecipheriv, createHmac, hkdfSync, randomBytes } from 'node:crypto'

import config from '../../config/encryption.js'
import { ApiError } from './errors.js'

/** Bytes in the master key and in each key derived from it. */
const KEY_BYTES = 32

/** Hex characters kept of each search word's hash: 128 bits. */
const TOKEN_LENGTH = 32

/** What every encrypted value starts with, naming the format. */
const PREFIX = 'enc:v1:'

const IV_BYTES = 12

const TAG_BYTES = 16

interface Keys {
  content: Buffer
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
    cached = { from: value, keys: { content: derive(master, 'content'), search: derive(master, 'search') } }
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

/** True for a value encryptText made, false for text stored before. */
export function isEncrypted(value: string): boolean {
  return value.startsWith(PREFIX)
}

/**
 * Encrypt a chunk's text with AES-256-GCM and a fresh random IV. "context"
 * is bound to the result as additional data (the owner and document), so
 * a value copied to another row cannot be read there.
 */
export function encryptText(plain: string, context: string): string {
  const iv = randomBytes(IV_BYTES)
  const cipher = createCipheriv('aes-256-gcm', keys().content, iv)
  cipher.setAAD(Buffer.from(context))
  const sealed = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()])

  return PREFIX + Buffer.concat([iv, cipher.getAuthTag(), sealed]).toString('base64')
}

/**
 * The text of a value encryptText made with the same context. Text stored
 * before encryption, which the backfill has not reached yet, is returned
 * as it is. A changed value, another row's value, or another key throws.
 */
export function decryptText(stored: string, context: string): string {
  if (!isEncrypted(stored)) {
    return stored
  }

  const bytes = Buffer.from(stored.slice(PREFIX.length), 'base64')
  const decipher = createDecipheriv('aes-256-gcm', keys().content, bytes.subarray(0, IV_BYTES))
  decipher.setAAD(Buffer.from(context))
  decipher.setAuthTag(bytes.subarray(IV_BYTES, IV_BYTES + TAG_BYTES))

  try {
    return Buffer.concat([decipher.update(bytes.subarray(IV_BYTES + TAG_BYTES)), decipher.final()]).toString('utf8')
  } catch {
    throw new Error('A stored chunk could not be decrypted: wrong AI_ENCRYPTION_KEY, or the value was changed or moved.')
  }
}
