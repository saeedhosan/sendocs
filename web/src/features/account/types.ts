export type PlanId = 'free' | 'pro' | 'max'

/** `GET /api/v1/account/usage`; the API is authoritative for every value. */
export type AccountUsage = {
  plan: PlanId
  requests: {
    used: number
    limit: number
    remaining: number
    /** Null for the non-resetting Free lifetime quota. */
    resetsAt: string | null
  }
  storage: {
    usedBytes: number
    limitBytes: number
  }
  itemsPerRequestLimit: number
  maxFileSizeBytes: number
}
