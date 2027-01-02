import { useEffect, useRef, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { useAuth } from '../../../app/providers/useAuth'
import { Alert } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { LoadingState } from '../../../components/feedback/LoadingState'
import { AuthLayout } from '../../../layouts/AuthLayout'
import { errorMessage } from '../../../lib/api/errors'
import { safeRedirectPath } from '../../../lib/redirect'
import { authApi } from '../api'

export function GoogleCallbackPage() {
  const [searchParams] = useSearchParams()
  const navigate = useNavigate()
  const { status, user, setSession } = useAuth()
  // Only a signed-in owner connecting Google in their settings gets here with a session.
  const connecting = user !== null
  const started = useRef(false)
  const [requestError, setRequestError] = useState<string | null>(null)

  const code = searchParams.get('code')
  const oauthState = searchParams.get('state')
  const providerError = searchParams.get('error')
  const callbackMessage = providerError
    ? providerError === 'access_denied'
      ? 'Google was cancelled. You can try again when you are ready.'
      : 'Google could not finish. Please try again.'
    : !code || !oauthState
      ? 'This Google link is incomplete or has expired. Please try again.'
      : null
  const message = callbackMessage ?? requestError
  const hasError = message !== null

  useEffect(() => {
    // Wait for the saved session, so its answer cannot replace the one from this callback.
    if (status === 'checking' || started.current || providerError || !code || !oauthState) {
      return
    }

    started.current = true

    authApi
      .googleCallback(code, oauthState)
      .then((payload) => {
        setSession(payload)
        const redirectTo = window.sessionStorage.getItem('sendocs.auth.redirect')
        window.sessionStorage.removeItem('sendocs.auth.redirect')
        navigate(safeRedirectPath(redirectTo) ?? '/dashboard', { replace: true })
      })
      .catch((error: unknown) => {
        setRequestError(errorMessage(error))
      })
  }, [code, navigate, oauthState, providerError, setSession, status])

  if (!hasError) {
    return (
      <AuthLayout>
        <LoadingState
          title={connecting ? 'Connecting Google' : 'Signing you in'}
          message="Finishing with Google. This should only take a moment."
        />
      </AuthLayout>
    )
  }

  return (
    <AuthLayout>
      <div className="mb-6">
        <h1 className="mb-2 text-2xl leading-8 font-semibold tracking-[-0.025em] text-foreground">
          {connecting ? 'Google was not connected' : 'Google sign-in failed'}
        </h1>
        <p className="text-sm leading-5 text-muted-foreground">
          {connecting
            ? 'You can still sign in with your password.'
            : "We couldn't sign you in with Google."}
        </p>
      </div>

      <Alert variant="destructive" className="mb-4">
        {message}
      </Alert>

      <Button className="w-full" onClick={() => navigate(connecting ? '/account' : '/login', { replace: true })}>
        {connecting ? 'Back to account' : 'Back to sign in'}
      </Button>
    </AuthLayout>
  )
}
