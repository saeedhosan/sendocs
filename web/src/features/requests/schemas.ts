import { z } from 'zod'
import type { ZodError } from 'zod'
import type { CreateRequestInput } from './types'

/** The Free plan's item limit, used until the owner's own limit is known. */
export const ITEM_LIMIT = 5

/** How long a client link can last. The API's default is 3 days too. */
export const EXPIRY_OPTIONS = [
  { days: 1, label: '24 hours' },
  { days: 3, label: '3 days' },
  { days: 7, label: '7 days' },
  { days: 15, label: '15 days' },
]
export const DEFAULT_EXPIRY_DAYS = 3

/*
 * Mirrors api/docs/openapi/requests.yml: title 1..200, 1..plan-limit items, each label
 * 1..200. The item count and label rules are also enforced by the API, so the
 * client only shortens the feedback loop.
 */
export const createRequestSchema = (itemLimit: number = ITEM_LIMIT) => z.object({
  title: z
    .string()
    .trim()
    .min(1, 'Enter a title.')
    .max(200, 'Title must be 200 characters or fewer.'),
  items: z
    .array(
      z.object({
        label: z
          .string()
          .trim()
          .min(1, 'Enter an item name.')
          .max(200, 'Item name must be 200 characters or fewer.'),
      }),
    )
    .min(1, 'Add at least one item.')
    .max(itemLimit, `Add no more than ${itemLimit} items.`),
})

/** Turn a Zod error into a flat `path -> message` map (`items.0.label`). */
export function requestFieldErrors(error: ZodError): Record<string, string> {
  const errors: Record<string, string> = {}

  for (const issue of error.issues) {
    const key = issue.path.join('.')

    if (key && !(key in errors)) {
      errors[key] = issue.message
    }
  }

  return errors
}

export function toCreateRequestInput(
  title: string,
  labels: string[],
  expiresInDays: number,
): CreateRequestInput {
  return {
    title: title.trim(),
    items: labels.map((label) => ({ label: label.trim() })),
    expiresInDays,
  }
}
