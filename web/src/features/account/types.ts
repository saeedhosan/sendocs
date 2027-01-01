export type PlanId = 'free' | 'pro' | 'max'

export type PaidPlanId = Exclude<PlanId, 'free'>

export type SubscriptionStatus = 'free' | 'active' | 'past_due' | 'canceling'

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
  subscription: {
    plan: PlanId
    status: SubscriptionStatus
    cancelAtPeriodEnd: boolean
    /** Renewal date, or when access ends while canceling. Null on Free. */
    currentPeriodEnd: string | null
    /** Set while a renewal payment is failing. */
  }
}

/** An AI app asking the owner for access. Its name is self-chosen. */
export type AppAuthorization = {
  appName: string
  redirectUri: string
  /** Whether the app also asks to create, change, and delete requests. */
  canWrite: boolean
  /** Whether it also asks to read files, which the owner allows one by one. */
  canReadFiles: boolean
  /** Whether it also asks to see the profile, plan, usage, and invoices. */
  canViewAccount: boolean
}

/** An AI app the owner has given access to. Its name is self-chosen. */
export type ConnectedApp = {
  id: string
  name: string
  lastActiveAt: string
  /** The files the owner lets it read. */
  files: AppFile[]
}

/** A client's file an AI app may read. `id` is the document's id. */
export type AppFile = {
  id: string
  name: string
  requestTitle: string
}
