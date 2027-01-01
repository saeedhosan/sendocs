import { useCallback, useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { EmptyState, ErrorState, LoadingState } from '@/components/feedback'
import { Alert } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { errorMessage } from '@/lib/api/errors'
import { formatDate } from '@/lib/format'
import { connectedAppsApi } from '../api'
import { AccountNavigation } from '../components/AccountNavigation'
import type { AppFile, ConnectedApp } from '../types'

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

  async function run(id: string, action: () => Promise<void>) {
    setPendingId(id)
    setActionError(null)

    try {
      await action()
    } catch (error) {
      setActionError(errorMessage(error))
    } finally {
      setPendingId(null)
    }
  }

  function disconnect(app: ConnectedApp) {
    return run(app.id, async () => {
      await connectedAppsApi.disconnect(app.id)
      setApps((current) => current?.filter(({ id }) => id !== app.id) ?? null)
    })
  }

  function removeFile(app: ConnectedApp, file: AppFile) {
    return run(app.id + file.id, async () => {
      await connectedAppsApi.removeFile(app.id, file.id)
      setApps(
        (current) =>
          current?.map((item) =>
            item.id === app.id ? { ...item, files: item.files.filter(({ id }) => id !== file.id) } : item,
          ) ?? null,
      )
    })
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
          <li key={app.id} className="px-5 py-4 sm:px-6">
            <div className="flex items-center justify-between gap-4">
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
            </div>
            {app.files.length === 0 ? null : (
              <div className="mt-4 rounded-lg bg-muted/50 px-4 py-3">
                <p className="text-sm font-medium text-foreground">Files it can read</p>
                <ul aria-label={`Files ${app.name} can read`} className="mt-1 divide-y divide-border">
                  {app.files.map((file) => (
                    <li key={file.id} className="flex items-center justify-between gap-4 py-2">
                      <div className="min-w-0 text-sm">
                        <p className="break-words text-foreground">{file.name}</p>
                        <p className="break-words text-muted-foreground">{file.requestTitle}</p>
                      </div>
                      <Button
                        variant="ghost"
                        size="sm"
                        disabled={pendingId !== null}
                        aria-label={`Stop ${app.name} from reading ${file.name}`}
                        onClick={() => void removeFile(app, file)}
                      >
                        {pendingId === app.id + file.id ? 'Removing…' : 'Remove'}
                      </Button>
                    </li>
                  ))}
                </ul>
                <p className="mt-2 text-xs text-muted-foreground">
                  After you remove a file, the app must ask you again. It keeps any text it has already read.
                </p>
              </div>
            )}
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
