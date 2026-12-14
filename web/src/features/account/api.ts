import { apiRequest } from '@/lib/api/client'
import type { AccountUsage, PaidPlanId } from './types'

export const accountApi = {
  usage(signal?: AbortSignal): Promise<AccountUsage> {
    return apiRequest<AccountUsage>('/account/usage', { signal })
  },
}

/** Plan changes are applied by the API from Stripe's state, never by the browser. */
export const billingApi = {
  startCheckout(plan: PaidPlanId): Promise<{ url: string }> {
    return apiRequest<{ url: string }>('/billing/checkout', { method: 'POST', body: { plan } })
  },
  changePlan(plan: PaidPlanId): Promise<void> {
    return apiRequest<void>('/billing/subscription/plan', { method: 'POST', body: { plan } })
  },
  cancel(): Promise<void> {
    return apiRequest<void>('/billing/subscription/cancel', { method: 'POST' })
  },
  resume(): Promise<void> {
    return apiRequest<void>('/billing/subscription/resume', { method: 'POST' })
  },
}
