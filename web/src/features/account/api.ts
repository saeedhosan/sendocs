import { apiRequest } from '@/lib/api/client'
import type { AccountUsage, AppAuthorization, ConnectedApp, PaidPlanId } from './types'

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
  /**
   * Stripe's Customer Portal, where a paying owner changes plan, cancels, or
   * resumes. With a plan, it opens on the page that confirms the switch.
   */
  openPortal(plan?: PaidPlanId): Promise<{ url: string }> {
    return apiRequest<{ url: string }>('/billing/portal', { method: 'POST', body: plan ? { plan } : undefined })
  },
}

export const connectedAppsApi = {
  list(signal?: AbortSignal): Promise<{ data: ConnectedApp[] }> {
    return apiRequest<{ data: ConnectedApp[] }>('/account/connected-apps', { signal })
  },
  disconnect(id: string): Promise<void> {
    return apiRequest<void>(`/account/connected-apps/${id}`, { method: 'DELETE' })
  },
  removeFile(appId: string, fileId: string): Promise<void> {
    return apiRequest<void>(`/account/connected-apps/${appId}/files/${fileId}`, { method: 'DELETE' })
  },
  /** `search` is the query string an AI app opened the approval page with. */
  authorization(search: string, signal?: AbortSignal): Promise<AppAuthorization> {
    return apiRequest<AppAuthorization>(`/mcp/authorization${search}`, { signal })
  },
  answer(search: string, approved: boolean): Promise<{ redirectUrl: string }> {
    return apiRequest<{ redirectUrl: string }>(`/mcp/authorization${search}`, { method: 'POST', body: { approved } })
  },
}
