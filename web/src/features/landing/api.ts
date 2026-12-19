import { apiRequest } from '@/lib/api/client'
import type { ContactInput } from './schemas'

/** Thin wrappers over the public landing operations. */
export const contactApi = {
  send(input: ContactInput & { website?: string }): Promise<void> {
    return apiRequest<void>('/contact', {
      method: 'POST',
      body: input,
    })
  },
}
