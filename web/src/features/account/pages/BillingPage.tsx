import { useCallback, useEffect, useState } from 'react'
import { Check } from 'lucide-react'
import { ErrorState, LoadingState } from '@/components/feedback'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Progress } from '@/components/ui/progress'
import { ApiError } from '@/lib/api/client'
import { accountApi } from '../api'
import { AccountNavigation } from '../components/AccountNavigation'
import { formatBytes, planName, PLANS } from '../lib/plans'
import type { AccountUsage } from '../types'

type Status = 'loading' | 'error' | 'ready'

function percent(used: number, limit: number): number {
  return limit > 0 ? Math.min(100, Math.round((used / limit) * 100)) : 0
}

function formatDate(value: string): string {
  return new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' }).format(new Date(value))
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
    const { requests, storage } = usage

    content = (
      <div className="space-y-6">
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
          See your plan, how much you have used, and what each plan includes.
        </p>
      </div>

      <div className="grid gap-8 md:grid-cols-[220px_minmax(0,1fr)]">
        <AccountNavigation />
        <section className="min-w-0">{content}</section>
      </div>
    </div>
  )
}
