import { DrizzleQueryError } from 'drizzle-orm/errors'

/** An error as it is written to the logs. */
export type LoggedError = {
  [key: string]: unknown
  type: string
  message: string
  stack: string
  code?: string
  statusCode?: number
  cause?: LoggedError
}

/** How many causes deep an error is followed. */
const MAX_DEPTH = 5

/**
 * The parts of an error that are safe to log. Errors can carry client
 * text: a failed query's message and `params` hold the chunk text,
 * question, or vector it was sent, and a provider error's
 * `requestBodyValues` holds the whole prompt. Only the type, the message,
 * the stack, and a code or HTTP status are kept, and a failed query keeps
 * its SQL without the values.
 */
export function safeError(error: unknown, depth = 0): LoggedError {
  if (!(error instanceof Error)) {
    return { type: typeof error, message: 'A non-error value was thrown.', stack: '' }
  }

  const type = error.constructor.name
  const message = error instanceof DrizzleQueryError ? `Failed query: ${error.query}` : error.message
  // The first stack lines repeat the message, values and all.
  const frames = (error.stack ?? '').split('\n').filter((line) => line.trimStart().startsWith('at '))
  const logged: LoggedError = { type, message, stack: [`${type}: ${message}`, ...frames].join('\n') }

  const { code, statusCode } = error as { code?: unknown; statusCode?: unknown }

  if (typeof code === 'string') {
    logged.code = code
  }

  if (typeof statusCode === 'number') {
    logged.statusCode = statusCode
  }

  if (error.cause !== undefined && depth < MAX_DEPTH) {
    logged.cause = safeError(error.cause, depth + 1)
  }

  return logged
}
