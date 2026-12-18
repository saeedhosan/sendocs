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
  /** Stripe's Customer Portal, where a paying owner changes plan, cancels, or resumes. */
  openPortal(): Promise<{ url: string }> {
    return apiRequest<{ url: string }>('/billing/portal', { method: 'POST' })
  },
}
