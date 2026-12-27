import { getCsrfToken } from './csrf'
import { readEvents, type ServerSentEvent } from './sse'

const envBase = import.meta.env.VITE_API_URL?.replace(/\/+$/, '') ?? ''

export const API_BASE = envBase ? `${envBase}/api/v1` : '/api/v1'

export type ApiErrorCode = string

export type ErrorEnvelope = {
  error: {
    code: ApiErrorCode
    message: string
    details?: Record<string, string>
  }
}

/**
 * A failed API call, carrying the published error envelope fields.
 *
 * `details` is a flat field-to-message map and is only present on
 * validation_failed responses.
 */
export class ApiError extends Error {
  readonly code: ApiErrorCode
  readonly status: number
  readonly details: Record<string, string>
  /** Whole seconds from `Retry-After`, present on rate-limited responses. */
  readonly retryAfter: number | null

  constructor(
    code: ApiErrorCode,
    message: string,
    status: number,
    details: Record<string, string> = {},
    retryAfter: number | null = null,
  ) {
    super(message)
    this.name = 'ApiError'
    this.code = code
    this.status = status
    this.details = details
    this.retryAfter = retryAfter
  }
}

/**
 * A session that the client believed was valid was rejected, so the app must
 * drop it and return to sign in. Registered by `AuthProvider`.
 */
let sessionInvalidHandler: (() => void) | null = null

export function setSessionInvalidHandler(handler: (() => void) | null): void {
  sessionInvalidHandler = handler
}

export function notifySessionInvalid(): void {
  sessionInvalidHandler?.()
}

function parseRetryAfter(header: string | null): number | null {
  if (header === null) {
    return null
  }

  const seconds = Number.parseInt(header, 10)

  return Number.isFinite(seconds) && seconds >= 0 ? seconds : null
}

export type HttpMethod = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE'

export type RequestOptions = {
  method?: HttpMethod
  body?: unknown
  signal?: AbortSignal
  /** Lets the API refuse a second copy of the same request. */
  idempotencyKey?: string
}

function isSafeMethod(method: HttpMethod): boolean {
  return method === 'GET'
}

async function parseError(response: Response): Promise<ApiError> {
  const retryAfter = parseRetryAfter(response.headers.get('Retry-After'))

  try {
    const payload = (await response.json()) as Partial<ErrorEnvelope>
    const error = payload.error

    if (error && typeof error.code === 'string') {
      return new ApiError(
        error.code,
        error.message ?? 'Something went wrong.',
        response.status,
        error.details ?? {},
        retryAfter,
      )
    }
  } catch {
    // Fall through to a generic error when the body is not the envelope.
  }

  return new ApiError(
    'internal_error',
    'Something went wrong. Try again.',
    response.status,
    {},
    retryAfter,
  )
}

async function send(
  path: string,
  { method = 'GET', body, signal, idempotencyKey }: RequestOptions,
  accept: string,
): Promise<Response> {
  const headers = new Headers({ Accept: accept })

  if (body !== undefined) {
    headers.set('Content-Type', 'application/json')
  }

  if (idempotencyKey !== undefined) {
    headers.set('Idempotency-Key', idempotencyKey)
  }

  if (!isSafeMethod(method)) {
    const token = getCsrfToken()

    if (token !== null) {
      headers.set('X-CSRF-Token', token)
    }
  }

  let response: Response

  try {
    const isAbsolute = envBase !== ''
    response = await fetch(`${API_BASE}${path}`, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
      credentials: isAbsolute ? 'include' : 'same-origin',
      signal,
    })
  } catch (cause) {
    if (cause instanceof DOMException && cause.name === 'AbortError') {
      throw cause
    }

    throw new ApiError(
      'network_error',
      'We could not reach the server. Check your connection and try again.',
      0,
    )
  }

  if (!response.ok) {
    const error = await parseError(response)

    // An `unauthenticated` rejection is an expired or revoked session, which
    // the shell answers by dropping it and returning to sign in. Other 401s
    // (`invalid_credentials`) belong to the calling form.
    if (error.code === 'unauthenticated') {
      notifySessionInvalid()
    }

    throw error
  }

  return response
}

/**
 * Call the versioned API on the same origin.
 *
 * Throws an {@link ApiError} for every non-2xx response, and a synthetic
 * `network_error` when the request never reaches the API.
 */
export async function apiRequest<T>(
  path: string,
  options: RequestOptions = {},
): Promise<T> {
  const response = await send(path, options, 'application/json')

  if (response.status === 204) {
    return undefined as T
  }

  return (await response.json()) as T
}

/** Like {@link apiRequest}, but yields the response's Server-Sent Events. */
export async function* apiStream(
  path: string,
  options: RequestOptions = {},
): AsyncGenerator<ServerSentEvent> {
  // JSON comes first so an error before the stream keeps the envelope.
  const response = await send(path, options, 'application/json, text/event-stream')

  if (response.body !== null) {
    yield* readEvents(response.body)
  }
}

/**
 * A stale CSRF token invalidates the in-memory session. The UI asks the owner
 * to sign in again, which obtains a fresh token without a session read.
 */
export async function withCsrfRetry<T>(attempt: () => Promise<T>): Promise<T> {
  try {
    return await attempt()
  } catch (error) {
    if (error instanceof ApiError && error.code === 'csrf_failed') {
      notifySessionInvalid()
    }

    throw error
  }
}
