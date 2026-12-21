import { createHash, timingSafeEqual } from 'node:crypto'

import type { FastifyRequest } from 'fastify'

import config from '../../../config/app.js'
import { ApiError } from '../../support/errors.js'

function digest(value: string): Buffer {
  return createHash('sha256').update(value).digest()
}

/**
 * Only the API may call the service: every route except GET /health needs
 * `Authorization: Bearer <AI_SERVICE_TOKEN>`. Hashing both sides first
 * makes the compare constant-time whatever the lengths. With no token
 * configured, every call is refused.
 */
export function verifyServiceToken(request: FastifyRequest): Promise<void> {
  const expected = config.serviceToken
  const header = request.headers.authorization ?? ''
  const given = header.startsWith('Bearer ') ? header.slice(7) : ''

  if (expected === '' || !timingSafeEqual(digest(given), digest(expected))) {
    return Promise.reject(ApiError.unauthenticated())
  }

  return Promise.resolve()
}
