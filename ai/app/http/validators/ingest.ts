const uuid = { type: 'string', format: 'uuid' } as const

/**
 * Body of POST /v1/ingest. The owner and request ids come from the API,
 * which resolved them from the session; a call without them is rejected
 * before any query runs.
 */
export const ingestSchema = {
  body: {
    type: 'object',
    additionalProperties: false,
    required: ['documentId', 'requestId', 'ownerId', 'generation', 'mimeType', 'downloadUrl', 'maxBytes'],
    properties: {
      documentId: uuid,
      requestId: uuid,
      ownerId: uuid,
      generation: { type: 'integer', minimum: 1 },
      mimeType: { type: 'string', minLength: 1, maxLength: 255 },
      downloadUrl: { type: 'string', minLength: 1, maxLength: 4096 },
      maxBytes: { type: 'integer', minimum: 1 },
    },
  },
} as const
