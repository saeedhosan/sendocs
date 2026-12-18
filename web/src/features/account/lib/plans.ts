import type { PlanId } from '../types'

export type PlanSummary = {
  id: PlanId
  name: string
  price: string
  requests: string
  items: string
  fileSize: string
  storage: string
}

/*
 * Display copy for the plan comparison. The values are owned by
 * docs/subscription.md; the signed-in owner's own limits always come from
 * `GET /api/v1/account/usage`.
 */
export const PLANS: PlanSummary[] = [
  {
    id: 'free',
    name: 'Free',
    price: '$0',
    requests: '5 requests in total',
    items: '5 items per request',
    fileSize: '10 MB per file',
    storage: '250 MB storage',
  },
  {
    id: 'pro',
    name: 'Pro',
    price: '$10 / month',
    requests: '25 requests per month',
    items: '10 items per request',
    fileSize: '25 MB per file',
    storage: '10 GB storage',
  },
  {
    id: 'max',
    name: 'Max',
    price: '$20 / month',
    requests: '100 requests per month',
    items: '20 items per request',
    fileSize: '50 MB per file',
    storage: '50 GB storage',
  },
]

export function planName(id: PlanId): string {
  return PLANS.find((plan) => plan.id === id)?.name ?? 'Free'
}

/** Binary units, matching how the API counts bytes. */
export function formatBytes(bytes: number): string {
  const units = ['B', 'KB', 'MB', 'GB']
  let value = bytes
  let unit = 0

  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024
    unit += 1
  }

  const rounded = unit === 0 || value >= 10 ? Math.round(value) : Math.round(value * 10) / 10

  return `${rounded} ${units[unit]}`
}

type StripeHost = 'checkout.stripe.com' | 'billing.stripe.com'

/**
 * Only Stripe-hosted pages may receive the browser. The API checks the URL
 * too; this guards against a compromised or misconfigured response.
 */
function isStripeHostedUrl(value: string, host: StripeHost): boolean {
  let url: URL

  try {
    url = new URL(value)
  } catch {
    return false
  }

  return (
    url.protocol === 'https:' &&
    url.hostname === host &&
    url.port === '' &&
    url.username === '' &&
    url.password === ''
  )
}

export function isStripeCheckoutUrl(value: string): boolean {
  return isStripeHostedUrl(value, 'checkout.stripe.com')
}

export function isStripePortalUrl(value: string): boolean {
  return isStripeHostedUrl(value, 'billing.stripe.com')
}
