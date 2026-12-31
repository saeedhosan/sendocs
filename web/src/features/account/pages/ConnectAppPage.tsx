import { useEffect, useState } from 'react'
import { useLocation } from 'react-router-dom'
import { useAuth } from '@/app/providers/useAuth'
import { ErrorState, LoadingState } from '@/components/feedback'
import { Alert } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { AuthLayout } from '@/layouts/AuthLayout'
import { errorMessage } from '@/lib/api/errors'
import { connectedAppsApi } from '../api'
import { redirectLabel } from '../lib/redirectLabel'
import type { AppAuthorization } from '../types'

/**
 * Where an AI app sends the owner to approve or deny access. The query holds
 * the app's OAuth parameters, which the API validates on both calls.
 */
export function ConnectAppPage() {
  const { search } = useLocation()
  const { user } = useAuth()
  const [app, setApp] = useState<AppAuthorization | null>(null)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [answerError, setAnswerError] = useState<string | null>(null)
  const [status, setStatus] = useState<'asking' | 'sending' | 'answered'>('asking')

  useEffect(() => {
    const controller = new AbortController()

    connectedAppsApi
      .authorization(search, controller.signal)
      .then(setApp)
      .catch((error: unknown) => {
        if (!controller.signal.aborted) {
          setLoadError(errorMessage(error))
        }
      })

    return () => controller.abort()
  }, [search])

  async function answer(approved: boolean) {
    setStatus('sending')
    setAnswerError(null)

    try {
      const { redirectUrl } = await connectedAppsApi.answer(search, approved)
      setStatus('answered')
      window.location.assign(redirectUrl)
    } catch (error) {
      setAnswerError(errorMessage(error))
      setStatus('asking')
    }
  }

  if (loadError !== null) {
    return (
      <AuthLayout>
        <ErrorState title="We could not connect this app" message={loadError} />
      </AuthLayout>
    )
  }

  if (app === null) {
    return (
      <AuthLayout>
        <LoadingState title="Checking the app" />
      </AuthLayout>
    )
  }

  if (status === 'answered') {
    // A desktop app opens on its own, which leaves this page behind.
    return (
      <AuthLayout>
        <LoadingState title={`Returning to ${app.appName}`} message="You can close this page once the app opens." />
      </AuthLayout>
    )
  }

  return (
    <AuthLayout>
      <h1 className="text-2xl leading-8 font-semibold tracking-[-0.025em] break-words text-foreground">
        Connect {app.appName} to Sendocs?
      </h1>
      <p className="mt-2 text-sm text-muted-foreground">
        Signed in as {user?.email}. You will return to{' '}
        <strong className="break-words text-foreground">{redirectLabel(app.redirectUri)}</strong>.
      </p>

      <ul className="mt-6 list-disc space-y-2 pl-5 text-sm text-foreground">
        <li>It can see your requests, and the names and details of uploaded files.</li>
        {app.canWrite ? (
          <>
            <li>It can create, change, and permanently delete requests and their files.</li>
            <li>It receives the private client link of each request it creates.</li>
          </>
        ) : (
          <li>It cannot change or delete anything.</li>
        )}
        {app.canViewAccount ? (
          <li>It can see your name, email address, plan, usage, and invoices.</li>
        ) : null}
        {app.canReadFiles ? (
          <>
            <li>
              It can read the text of a file and send it to its AI provider. Sendocs has the app ask you
              the first time for each file.
            </li>
            <li>
              A client’s file can hold hidden instructions. If this app also has other tools, such as
              email, they could trick it into sharing the text.
            </li>
          </>
        ) : (
          <li>It cannot open files.</li>
        )}
      </ul>

      <p className="mt-6 text-sm text-muted-foreground">
        Sendocs has not checked this app. Only allow it if you started this from an app you trust. You
        can disconnect it later under Connected apps in your account settings.
      </p>

      {answerError === null ? null : (
        <Alert variant="destructive" className="mt-6">
          {answerError}
        </Alert>
      )}

      <div className="mt-6 grid grid-cols-2 gap-3">
        <Button variant="outline" disabled={status === 'sending'} onClick={() => void answer(false)}>
          Cancel
        </Button>
        <Button disabled={status === 'sending'} onClick={() => void answer(true)}>
          Allow access
        </Button>
      </div>
    </AuthLayout>
  )
}
