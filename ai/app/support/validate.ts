import type { z } from 'zod'

import { ApiError } from './errors.js'

/**
 * Validate data with a Zod schema, like Laravel's $request->validate():
 * returns the typed data, or throws a 422 with one message per field.
 */
export function validate<T extends z.ZodType>(schema: T, data: unknown): z.infer<T> {
  const result = schema.safeParse(data)

  if (!result.success) {
    const fields: Record<string, string> = {}

    for (const issue of result.error.issues) {
      const field = issue.path.join('.') || 'body'

      fields[field] ??= issue.message
    }

    throw ApiError.validation(fields)
  }

  return result.data
}
