import { z } from 'zod'
import { emailSchema } from '@/features/auth/schemas'

/* Mirrors POST /api/v1/contact in api/docs/openapi/contact.yml. */

export const CONTACT_TOPICS = [
  { value: 'support', label: 'Support' },
  { value: 'billing', label: 'Billing' },
  { value: 'sales', label: 'Sales' },
  { value: 'privacy', label: 'Privacy' },
  { value: 'other', label: 'Other' },
] as const

export type ContactTopic = (typeof CONTACT_TOPICS)[number]['value']

export const contactSchema = z.object({
  name: z
    .string()
    .trim()
    .min(1, 'Enter your name.')
    .max(100, 'Name must be 100 characters or fewer.'),
  email: emailSchema,
  topic: z.enum(['support', 'billing', 'sales', 'privacy', 'other'], {
    error: 'Choose a topic.',
  }),
  message: z
    .string()
    .trim()
    .min(10, 'Message must be at least 10 characters.')
    .max(5000, 'Message must be 5,000 characters or fewer.'),
})

export type ContactInput = z.infer<typeof contactSchema>
