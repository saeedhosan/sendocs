import type { FastifyReply, FastifyRequest } from 'fastify'

import {
  type IndexStatus,
  type IndexVersions,
  activateIndexVersion,
  indexStatus,
  pruneIndexVersion,
} from '../../services/index-versions.js'
import { validate } from '../../support/validate.js'
import { indexVersionRequest } from '../validators/index-version.js'

/**
 * GET /v1/index: the active and target index versions and how far a
 * migration has come.
 */
export function showIndex(): Promise<IndexStatus> {
  return indexStatus()
}

/**
 * POST /v1/index/activate: switch search to the target version once it
 * covers every document; `409 index_incomplete` until then.
 */
export function activateIndex(request: FastifyRequest): Promise<IndexVersions> {
  const { indexVersion } = validate(indexVersionRequest, request.body)

  return activateIndexVersion(indexVersion)
}

/**
 * POST /v1/index/prune: delete a retired version and its chunks.
 */
export async function pruneIndex(request: FastifyRequest, reply: FastifyReply): Promise<void> {
  const { indexVersion } = validate(indexVersionRequest, request.body)

  await pruneIndexVersion(indexVersion)

  await reply.code(204).send()
}
