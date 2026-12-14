import { apiRequest } from '@/lib/api/client'
import type { AccountUsage } from './types'

export const accountApi = {
  usage(signal?: AbortSignal): Promise<AccountUsage> {
    return apiRequest<AccountUsage>('/account/usage', { signal })
  },
}
