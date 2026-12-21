import type { FastifyReply, FastifyRequest } from 'fastify'

import type { DeletionScope } from '../../models/deletion.js'
import { deleteChunks } from '../../services/chunk-store.js'
import { validate } from '../../support/validate.js'
import { deleteParams } from '../validators/delete.js'

function destroy(scope: DeletionScope) {
  return async (request: FastifyRequest, reply: FastifyReply): Promise<void> => {
    const { id } = validate(deleteParams, request.params)

    await deleteChunks(scope, id)

    await reply.code(204).send()
  }
}

/**
 * DELETE /v1/documents/{id}, /v1/requests/{id}, /v1/owners/{id}: remove
 * everything stored for that id. Idempotent: an unknown id is also 204.
 */
export const deleteDocument = destroy('document')
export const deleteRequest = destroy('request')
export const deleteOwner = destroy('owner')
