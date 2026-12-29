import { lookup } from 'node:dns/promises'
import { isIP } from 'node:net'

import config from '../../config/downloads.js'
import { ApiError } from '../support/errors.js'
import { classifyAddress } from './address-policy.js'

/**
 * The file is larger than the owner's plan allows; it is reported as
 * unsupported rather than failed, because retrying cannot help.
 */
export class FileTooLargeError extends Error {}

function refuse(reason: string): ApiError {
  return new ApiError('download_refused', `The download URL was refused: ${reason}.`, 422)
}

/**
 * Seconds to wait for storage to answer, for each part of the body, and
 * for the whole download.
 */
const connectTimeout = 5
const readTimeout = 15
const totalTimeout = 60

/** Resolve a host name to every address it points to. */
export type Resolver = (host: string) => Promise<string[]>

const systemResolver: Resolver = async (host) =>
  (await lookup(host, { all: true })).map((entry) => entry.address)

let resolver: Resolver = systemResolver

/** Swap the DNS resolver, for tests; call with nothing to restore it. */
export function useResolver(replacement?: Resolver): void {
  resolver = replacement ?? systemResolver
}

/**
 * Check a download URL against the trusted origins: it must parse, carry
 * no user name or password, and match one origin exactly, so the scheme,
 * host, and port are all fixed by configuration.
 */
export function checkUrl(url: string, origins: readonly string[] = config.origins): URL {
  let parsed: URL

  try {
    parsed = new URL(url)
  } catch {
    throw refuse('not a valid URL')
  }

  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    throw refuse(`${parsed.protocol} is not allowed`)
  }

  if (parsed.username !== '' || parsed.password !== '') {
    throw refuse('credentials in the URL are not allowed')
  }

  if (!origins.includes(parsed.origin)) {
    throw refuse('the host is not a trusted download origin')
  }

  return parsed
}

/**
 * Wait for the next part of the body, at most readTimeout seconds, so a
 * storage host that stops sending cannot hold the download open.
 */
async function withReadTimeout<T>(read: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined

  const timeout = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => {
      reject(new Error('read timed out'))
    }, readTimeout * 1000)
  })

  try {
    return await Promise.race([read, timeout])
  } finally {
    clearTimeout(timer)
  }
}

/**
 * Resolve the URL's host and check every address it points to, so a
 * trusted name that resolves to a metadata, link-local, or (unless
 * allowed) private address is refused. A name with any bad address is
 * refused whole, because the fetch may connect to any of them.
 */
export async function checkHost(url: URL, allowPrivate: boolean = config.allowPrivateNetworks): Promise<void> {
  const host = url.hostname.replace(/^\[(.*)\]$/, '$1')
  let addresses: string[]

  if (isIP(host) !== 0) {
    addresses = [host]
  } else {
    try {
      addresses = await resolver(host)
    } catch {
      throw new ApiError('download_failed', 'The storage host could not be resolved.', 502)
    }
  }

  if (addresses.length === 0) {
    throw new ApiError('download_failed', 'The storage host could not be resolved.', 502)
  }

  for (const address of addresses) {
    const kind = classifyAddress(address)

    if (kind === 'blocked') {
      throw refuse('the host points to a blocked address')
    }

    if (kind === 'private' && !allowPrivate) {
      throw refuse('the host points to a private address')
    }
  }
}

/**
 * Download a file from the signed storage URL the API sends. Only the
 * API can call the service, but the URL is still checked against the
 * trusted origins (AI_DOWNLOAD_ORIGINS), in case a token or the API's
 * configuration leaks, and its host's addresses are checked
 * (checkHost). Redirects are not followed, and the size is checked while streaming, so an oversized file
 * is never held in memory.
 */
export async function download(url: string, maxBytes: number): Promise<Uint8Array> {
  const target = checkUrl(url)
  await checkHost(target)
  const total = AbortSignal.timeout(totalTimeout * 1000)
  const connect = new AbortController()
  const connectTimer = setTimeout(() => {
    connect.abort()
  }, connectTimeout * 1000)

  let response: Response

  try {
    response = await fetch(target, { redirect: 'manual', signal: AbortSignal.any([total, connect.signal]) })
  } catch {
    throw new ApiError('download_failed', 'The file could not be downloaded.', 502)
  } finally {
    clearTimeout(connectTimer)
  }

  if (response.status >= 300 && response.status < 400) {
    throw refuse('redirects are not followed')
  }

  if (!response.ok || response.body === null) {
    throw new ApiError('download_failed', `Storage answered ${String(response.status)}.`, 502)
  }

  if (Number(response.headers.get('content-length') ?? 0) > maxBytes) {
    await response.body.cancel()
    throw new FileTooLargeError()
  }

  const parts: Uint8Array[] = []
  const reader: ReadableStreamDefaultReader<Uint8Array> = (response.body as ReadableStream<Uint8Array>).getReader()
  let size = 0

  try {
    for (;;) {
      const { done, value } = await withReadTimeout(reader.read())

      if (done) {
        break
      }

      size += value.byteLength

      if (size > maxBytes) {
        throw new FileTooLargeError()
      }

      parts.push(value)
    }
  } catch (error) {
    await reader.cancel().catch(() => undefined)

    if (error instanceof FileTooLargeError) {
      throw error
    }

    throw new ApiError('download_failed', 'The download was interrupted.', 502)
  }

  const file = new Uint8Array(size)
  let offset = 0

  for (const part of parts) {
    file.set(part, offset)
    offset += part.byteLength
  }

  return file
}
