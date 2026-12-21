import { z } from 'zod'

/**
 * Route params of the DELETE endpoints: one id from the API.
 */
export const deleteParams = z.strictObject({
  id: z.uuid(),
})
