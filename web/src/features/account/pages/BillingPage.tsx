import { useCallback, useEffect, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { Check } from 'lucide-react'
import { ErrorState, LoadingState } from '@/components/feedback'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Progress } from '@/components/ui/progress'
import { ApiError } from '@/lib/api/client'
import { accountApi, billingApi } from '../api'
import { AccountNavigation } from '../components/AccountNavigation'
import { formatBytes, isStripeCheckoutUrl, isUpgrade, planName, PLANS } from '../lib/plans'
import type { AccountUsage, PaidPlanId, PlanId } from '../types'

type Status = 'loading' | 'error' | 'ready'

function percent(used: number, limit: number): number {
  return limit > 0 ? Math.min(100, Math.round((used / limit) * 100)) : 0
}

function formatDate(value: string): string {
  return new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' }).format(new Date(value))
}

/** How long to wait before re-reading usage after a successful checkout. */
const CHECKOUT_CONFIRM_DELAY_MS = 3000

type Notice = { title: string; description: string; tone: 'default' | 'destructive' }

function checkoutNotice(result: string | null): Notice | null {
  if (result === 'success') {
    return {
      title: 'Payment received',
      description: 'Your new plan appears here as soon as Stripe confirms the payment.',
      tone: 'default',
    }
  }

  if (result === 'cancelled') {
    return {
      title: 'Checkout cancelled',
      description: 'You have not been charged, and your plan has not changed.',
      tone: 'default',
    }
  }

  return null
}

/** The standing notice for a subscription that needs the owner's attention. */
function subscriptionNotice(usage: AccountUsage): Notice | null {
  const { subscription } = usage
  const paidPlan = planName(subscription.plan)

  if (subscription.status === 'past_due') {
    const deadline =
      subscription.gracePeriodEndsAt === null ? '' : ` before ${formatDate(subscription.gracePeriodEndsAt)}`

    return {
      title: 'Your last payment failed',
      description:
        usage.plan === 'free'
          ? `Free limits apply until the open ${paidPlan} invoice is paid. Use the payment link Stripe emailed you.`
          : `Pay the open invoice from the link Stripe emailed you${deadline} to keep ${paidPlan}.`,
      tone: 'destructive',
    }
  }

  if (subscription.status === 'disputed') {
    return {
      title: 'A payment is disputed',
      description: `Free limits apply until the dispute is resolved. Your ${paidPlan} plan is restored if it is resolved in your favour.`,
      tone: 'destructive',
    }
  }

  if (subscription.status === 'canceling' && subscription.currentPeriodEnd !== null) {
    return {
      title: 'Your plan is ending',
      description: `You keep ${paidPlan} until ${formatDate(subscription.currentPeriodEnd)}, then move to Free. Your requests and files are kept.`,
      tone: 'default',
    }
  }

  return null
}

function NoticeAlert({ notice }: { notice: Notice }) {
  return (
    <Alert variant={notice.tone}>
      <AlertTitle>{notice.title}</AlertTitle>
      <AlertDescription>{notice.description}</AlertDescription>
    </Alert>
  )
}

function UsageMeter({
  label,
  value,
  summary,
  hint,
}: {
  label: string
  value: number
  summary: string
  hint: string
}) {
  return (
    <div className="space-y-2">
      <div className="flex items-baseline justify-between gap-4">
        <p className="text-sm font-medium text-foreground">{label}</p>
        <p className="text-sm tabular-nums text-muted-foreground">{summary}</p>
      </div>
      <Progress value={value} aria-label={label} />
      <p className="text-xs text-muted-foreground">{hint}</p>
    </div>
  )
}

export function BillingPage() {
  const [status, setStatus] = useState<Status>('loading')
  const [usage, setUsage] = useState<AccountUsage | null>(null)
  const [searchParams] = useSearchParams()
  const checkoutResult = searchParams.get('checkout')
  const [notice, setNotice] = useState<Notice | null>(() => checkoutNotice(checkoutResult))
  const [pending, setPending] = useState<string | null>(null)
  const [actionError, setActionError] = useState<string | null>(null)

  const load = useCallback((signal?: AbortSignal) => {
    return accountApi
      .usage(signal)
      .then((next) => {
        setUsage(next)
        setStatus('ready')
      })
      .catch((error) => {
        // A rejected session is handled centrally by the shell.
        if (signal?.aborted || (error instanceof ApiError && error.code === 'unauthenticated')) {
          return
        }

        setStatus('error')
      })
  }, [])

  useEffect(() => {
    const controller = new AbortController()
    void load(controller.signal)

    return () => controller.abort()
  }, [load])

  // The webhook usually lands within seconds of the Checkout redirect.
  const awaitingCheckout =
    checkoutResult === 'success' && usage !== null && usage.subscription.status === 'free'

  useEffect(() => {
    if (!awaitingCheckout) {
      return
    }

    const timer = window.setTimeout(() => void load(), CHECKOUT_CONFIRM_DELAY_MS)

    return () => window.clearTimeout(timer)
  }, [awaitingCheckout, load])

  function runAction(key: string, action: () => Promise<Notice | null>) {
    setPending(key)
    setActionError(null)

    action()
      .then((next) => {
        if (next !== null) {
          setNotice(next)
        }

        return load()
      })
      .catch((error: unknown) => {
        setActionError(
          error instanceof ApiError ? error.message : 'Something went wrong. Try again in a moment.',
        )
      })
      .finally(() => setPending(null))
  }

  function startCheckout(plan: PaidPlanId) {
    setPending(`plan:${plan}`)
    setActionError(null)

    billingApi
      .startCheckout(plan)
      .then(({ url }) => {
        if (!isStripeCheckoutUrl(url)) {
          throw new Error('Unexpected checkout URL')
        }

        window.location.assign(url)
      })
      .catch((error: unknown) => {
        setPending(null)
        setActionError(
          error instanceof ApiError ? error.message : 'Something went wrong. Try again in a moment.',
        )
      })
  }

  function changePlan(current: PlanId, plan: PaidPlanId, renewsAt: string | null) {
    runAction(`plan:${plan}`, () =>
      billingApi.changePlan(plan).then(() =>
        isUpgrade(current, plan)
          ? { title: `You are now on ${planName(plan)}`, description: 'Your new limits apply now.', tone: 'default' as const }
          : {
              title: `Switching to ${planName(plan)}`,
              description:
                renewsAt === null
                  ? `${planName(current)} stays active until your next renewal.`
                  : `${planName(current)} stays active until ${formatDate(renewsAt)}, then ${planName(plan)} starts.`,
              tone: 'default' as const,
            },
      ),
    )
  }

  function planAction(planId: PlanId, current: AccountUsage['subscription']) {
    if (planId === 'free') {
      return null
    }

    const busy = pending !== null
    const loading = pending === `plan:${planId}`

    if (current.status === 'free') {
      return (
        <Button className="mt-4 w-full" disabled={busy} onClick={() => startCheckout(planId)}>
          {loading ? 'Opening checkout…' : `Upgrade to ${planName(planId)}`}
        </Button>
      )
    }

    if (current.status !== 'active' || planId === current.plan) {
      return null
    }

    const upgrade = isUpgrade(current.plan, planId)

    return (
      <Button
        className="mt-4 w-full"
        variant={upgrade ? 'default' : 'outline'}
        disabled={busy}
        onClick={() => changePlan(current.plan, planId, current.currentPeriodEnd)}
      >
        {loading
          ? 'Updating…'
          : upgrade
            ? `Upgrade to ${planName(planId)}`
            : `Switch to ${planName(planId)} at renewal`}
      </Button>
    )
  }

  let content

  if (status === 'loading') {
    content = <LoadingState title="Loading billing and usage" />
  } else if (status === 'error' || usage === null) {
    content = (
      <ErrorState
        message="We could not load your plan and usage."
        action={
          <Button
            variant="secondary"
            onClick={() => {
              setStatus('loading')
              void load()
            }}
          >
            Retry
          </Button>
        }
      />
    )
  } else {
    const { requests, storage, subscription } = usage
    const standing = subscriptionNotice(usage)

    content = (
      <div className="space-y-6">
        {notice === null ? null : <NoticeAlert notice={notice} />}
        {standing === null ? null : <NoticeAlert notice={standing} />}
        {actionError === null ? null : (
          <Alert variant="destructive">
            <AlertTitle>That did not work</AlertTitle>
            <AlertDescription>{actionError}</AlertDescription>
          </Alert>
        )}

        <div className="rounded-xl border border-border bg-card">
          <div className="flex items-start justify-between gap-4 border-b border-border px-5 py-4 sm:px-6">
            <div>
              <h2 className="font-semibold text-foreground">Current plan</h2>
              <p className="mt-1 text-sm text-muted-foreground">
                Your limits and what you have used so far.
              </p>
            </div>
            <Badge>{planName(usage.plan)}</Badge>
          </div>

          {subscription.status === 'active' || subscription.status === 'canceling' ? (
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border px-5 py-4 sm:px-6">
              <p className="text-sm text-muted-foreground">
                {subscription.currentPeriodEnd === null
                  ? null
                  : subscription.status === 'canceling'
                    ? `Ends on ${formatDate(subscription.currentPeriodEnd)}.`
                    : `Renews on ${formatDate(subscription.currentPeriodEnd)}.`}
              </p>
              {subscription.status === 'canceling' ? (
                <Button
                  variant="secondary"
                  disabled={pending !== null}
                  onClick={() =>
                    runAction('resume', () =>
                      billingApi.resume().then(() => ({
                        title: 'Your plan will renew',
                        description: `${planName(subscription.plan)} continues as usual.`,
                        tone: 'default' as const,
                      })),
                    )
                  }
                >
                  {pending === 'resume' ? 'Resuming…' : 'Resume plan'}
                </Button>
              ) : (
                <Button
                  variant="outline"
                  disabled={pending !== null}
                  onClick={() => runAction('cancel', () => billingApi.cancel().then(() => null))}
                >
                  {pending === 'cancel' ? 'Cancelling…' : 'Cancel plan'}
                </Button>
              )}
            </div>
          ) : null}

          <div className="space-y-6 px-5 py-6 sm:px-6">
            <UsageMeter
              label="Requests"
              value={percent(requests.used, requests.limit)}
              summary={`${requests.used} of ${requests.limit} used`}
              hint={
                requests.resetsAt === null
                  ? `${requests.remaining} left. Free requests do not reset.`
                  : `${requests.remaining} left. Resets on ${formatDate(requests.resetsAt)}.`
              }
            />
            <UsageMeter
              label="Storage"
              value={percent(storage.usedBytes, storage.limitBytes)}
              summary={`${formatBytes(storage.usedBytes)} of ${formatBytes(storage.limitBytes)}`}
              hint="Files waiting to be deleted count until cleanup finishes."
            />
            <dl className="grid gap-4 border-t border-border pt-5 sm:grid-cols-2">
              <div>
                <dt className="text-xs text-muted-foreground">Items per request</dt>
                <dd className="mt-1 text-sm font-medium text-foreground">
                  Up to {usage.itemsPerRequestLimit}
                </dd>
              </div>
              <div>
                <dt className="text-xs text-muted-foreground">Largest file</dt>
                <dd className="mt-1 text-sm font-medium text-foreground">
                  {formatBytes(usage.maxFileSizeBytes)}
                </dd>
              </div>
            </dl>
          </div>
        </div>

        <div className="rounded-xl border border-border bg-card">
          <div className="border-b border-border px-5 py-4 sm:px-6">
            <h2 className="font-semibold text-foreground">Plans</h2>
            <p className="mt-1 text-sm text-muted-foreground">
              Compare what each plan includes. Prices are in USD.
            </p>
          </div>
          <ul className="grid gap-4 px-5 py-6 sm:px-6 md:grid-cols-3" aria-label="Plans">
            {PLANS.map((plan) => {
              const current = plan.id === usage.plan

              return (
                <li
                  key={plan.id}
                  className={`rounded-lg border p-4 ${current ? 'border-primary' : 'border-border'}`}
                  aria-current={current ? 'true' : undefined}
                >
                  <div className="flex items-center justify-between gap-2">
                    <p className="font-semibold text-foreground">{plan.name}</p>
                    {current ? <Badge variant="secondary">Current plan</Badge> : null}
                  </div>
                  <p className="mt-1 text-sm text-muted-foreground">{plan.price}</p>
                  <ul className="mt-4 space-y-2 text-sm text-foreground">
                    {[plan.requests, plan.items, plan.fileSize, plan.storage].map((line) => (
                      <li key={line} className="flex items-start gap-2">
                        <Check className="mt-0.5 size-4 shrink-0 text-primary" aria-hidden="true" />
                        {line}
                      </li>
                    ))}
                  </ul>
                  {planAction(plan.id, subscription)}
                </li>
              )
            })}
          </ul>
        </div>
      </div>
    )
  }

  return (
    <div className="mx-auto w-full max-w-5xl pb-12">
      <div className="mb-8">
        <h1 className="text-2xl font-semibold tracking-tight text-foreground">Billing &amp; usage</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          See your plan, how much you have used, and change or cancel it.
        </p>
      </div>

      <div className="grid gap-8 md:grid-cols-[220px_minmax(0,1fr)]">
        <AccountNavigation />
        <section className="min-w-0">{content}</section>
      </div>
    </div>
  )
}
