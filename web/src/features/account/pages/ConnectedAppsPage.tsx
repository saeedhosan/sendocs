import { useCallback, useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { EmptyState, ErrorState, LoadingState } from '@/components/feedback'
import { Alert } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { errorMessage } from '@/lib/api/errors'
import { formatDate } from '@/lib/format'
import { connectedAppsApi } from '../api'
import { AccountNavigation } from '../components/AccountNavigation'
import type { ConnectedApp } from '../types'

export function ConnectedAppsPage() {
  const [apps, setApps] = useState<ConnectedApp[] | null>(null)
  const [loadFailed, setLoadFailed] = useState(false)
  const [pendingId, setPendingId] = useState<string | null>(null)
  const [actionError, setActionError] = useState<string | null>(null)

  const load = useCallback((signal?: AbortSignal) => {
    return connectedAppsApi
      .list(signal)
      .then(({ data }) => {
        setApps(data)
        setLoadFailed(false)
      })
      .catch(() => {
        if (!signal?.aborted) {
          setLoadFailed(true)
        }
      })
  }, [])

  useEffect(() => {
    const controller = new AbortController()
    void load(controller.signal)

    return () => controller.abort()
  }, [load])

  async function disconnect(app: ConnectedApp) {
    setPendingId(app.id)
    setActionError(null)

    try {
      await connectedAppsApi.disconnect(app.id)
      setApps((current) => current?.filter(({ id }) => id !== app.id) ?? null)
    } catch (error) {
      setActionError(errorMessage(error))
    } finally {
      setPendingId(null)
    }
  }

  let content

  if (loadFailed) {
    content = (
      <ErrorState
        message="We could not load your connected apps."
        action={
          <Button variant="secondary" onClick={() => void load()}>
            Retry
          </Button>
        }
      />
    )
  } else if (apps === null) {
    content = <LoadingState title="Loading connected apps" />
  } else if (apps.length === 0) {
    content = <EmptyState title="No connected apps" message="AI apps you allow to see your requests appear here." />
  } else {
    content = (
      <ul className="divide-y divide-border">
        {apps.map((app) => (
          <li key={app.id} className="flex items-center justify-between gap-4 px-5 py-4 sm:px-6">
            <div className="min-w-0">
              <p className="break-words font-medium text-foreground">{app.name}</p>
              <p className="mt-1 text-sm text-muted-foreground">Last active {formatDate(app.lastActiveAt)}</p>
            </div>
            <Button
              variant="outline"
              disabled={pendingId !== null}
              aria-label={`Disconnect ${app.name}`}
              onClick={() => void disconnect(app)}
            >
              {pendingId === app.id ? 'Disconnecting…' : 'Disconnect'}
            </Button>
          </li>
        ))}
      </ul>
    )
  }

  return (
    <div className="mx-auto w-full max-w-5xl pb-12">
      <div className="mb-8">
        <h1 className="text-2xl font-semibold tracking-tight text-foreground">Connected apps</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          AI apps that can see your requests and file details. Disconnecting one ends its access right away.{' '}
          <Link to="/docs/mcp" className="font-medium text-primary hover:underline">
            How to connect an app
          </Link>
        </p>
      </div>

      <div className="grid gap-8 md:grid-cols-[220px_minmax(0,1fr)]">
        <AccountNavigation />

        <section className="min-w-0 space-y-4">
          {actionError === null ? null : <Alert variant="destructive">{actionError}</Alert>}
          <div className="rounded-xl border border-border bg-card">{content}</div>
        </section>
      </div>
    </div>
  )
}
