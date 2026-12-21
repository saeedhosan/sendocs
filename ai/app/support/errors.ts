import type { FastifyError, FastifyInstance } from 'fastify'

/**
 * An error the caller can act on, sent in the shared envelope
 * `{ "error": { "code", "message", "details?" } }`, like the API's
 * ApiException.
 */
export class ApiError extends Error {
  constructor(
    public readonly code: string,
    message: string,
    public readonly status: number,
    public readonly details?: Record<string, unknown>,
  ) {
    super(message)
  }

  static unauthenticated(): ApiError {
    return new ApiError('unauthenticated', 'A valid service token is required.', 401)
  }

  static validation(details: Record<string, unknown>): ApiError {
    return new ApiError('validation_failed', 'The given data was invalid.', 422, details)
  }
}

/**
 * Send every error in the envelope. Unexpected errors are logged and
 * answered with a generic message, so nothing internal reaches the caller.
 */
export function registerErrorHandler(app: FastifyInstance): void {
  app.setErrorHandler((error: FastifyError | ApiError, request, reply) => {
    if (error instanceof ApiError) {
      return reply
        .status(error.status)
        .send({ error: { code: error.code, message: error.message, details: error.details } })
    }

    if (error.validation !== undefined) {
      const fields = Object.fromEntries(
        error.validation.map((issue) => [issue.instancePath.replace(/^\//, '') || 'body', issue.message]),
      )
      const invalid = ApiError.validation(fields)

      return reply
        .status(invalid.status)
        .send({ error: { code: invalid.code, message: invalid.message, details: invalid.details } })
    }

    request.log.error(error)

    return reply
      .status(500)
      .send({ error: { code: 'internal_error', message: 'Something went wrong.', details: { requestId: request.id } } })
  })

  app.setNotFoundHandler((_request, reply) =>
    reply.status(404).send({ error: { code: 'not_found', message: 'Not found.' } }),
  )
}
