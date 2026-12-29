import config from '../../config/downloads.js'
import { ApiError } from '../support/errors.js'

/**
 * The file is larger than the owner's plan allows; it is reported as
 * unsupported rather than failed, because retrying cannot help.
 */
export class FileTooLargeError extends Error {}

function refuse(reason: string): ApiError {
  return new ApiError('download_refused', `The download URL was refused: ${reason}.`, 422)
}

/** Seconds to wait for storage to answer, and for the whole download. */
const connectTimeout = 5
const totalTimeout = 60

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
 * Download a file from the signed storage URL the API sends. Only the
 * API can call the service, but the URL is still checked against the
 * trusted origins (AI_DOWNLOAD_ORIGINS), in case a token or the API's
 * configuration leaks. Redirects are not followed, and the size is checked while streaming, so an oversized file
 * is never held in memory.
 */
export async function download(url: string, maxBytes: number): Promise<Uint8Array> {
  const target = checkUrl(url)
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
  let size = 0

  try {
    for await (const part of response.body as AsyncIterable<Uint8Array>) {
      size += part.byteLength

      if (size > maxBytes) {
        throw new FileTooLargeError()
      }

      parts.push(part)
    }
  } catch (error) {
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
