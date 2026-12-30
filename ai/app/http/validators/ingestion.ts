import { z } from 'zod'

/** Body of POST /v1/documents/missing: documents the API holds as ready. */
export const missingDocumentsRequest = z.strictObject({
  documentIds: z.array(z.uuid()).min(1).max(500),
})

/** Route params of GET /v1/documents/{id}/ingestions. */
export const ingestionParams = z.strictObject({
  id: z.uuid(),
})
