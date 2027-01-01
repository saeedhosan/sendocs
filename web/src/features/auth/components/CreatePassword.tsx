import { useState } from 'react'
import { Link } from 'react-router-dom'
import { Alert } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Spinner } from '@/components/ui/spinner'
import { app } from '@/config/app'
import { AuthLayout } from '@/layouts/AuthLayout'
import { errorMessage } from '@/lib/api/errors'
import { authApi } from '../api'

/**
 * For an owner who signed up with Google. The password is chosen from an
 * emailed link, so a stolen session alone cannot add one.
 */
export function CreatePassword({ email }: { email: string }) {
  const [sent, setSent] = useState(false)
  const [formError, setFormError] = useState<string | null>(null)
  const [submitting, setSubmitting] = useState(false)

  async function handleSend() {
    setFormError(null)
    setSubmitting(true)

    try {
      await authApi.forgotPassword(email)
      setSent(true)
    } catch (error) {
      setSent(false)
      setFormError(errorMessage(error))
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <AuthLayout headerAction={{ label: 'Back to account', to: '/account' }}>
      <div className="mb-6">
        <h1 className="mb-2 text-2xl leading-8 font-semibold tracking-[-0.025em] text-foreground">Create a password</h1>
        <p className="text-sm leading-5 text-muted-foreground">
          You sign in to {app.name} with Google. Add a password to sign in with
          your email as well. Google sign-in keeps working.
        </p>
      </div>

      {formError ? (
        <Alert variant="destructive" role="alert" className="mb-4">
          {formError}
        </Alert>
      ) : null}
      {sent ? (
        <Alert role="status" className="mb-4">
          We sent a link to {email}. Open it to choose your password.
        </Alert>
      ) : (
        <p className="mb-4 text-sm leading-5 text-muted-foreground">
          We will email a link to{' '}
          <span className="font-medium text-foreground">{email}</span>. Creating
          the password signs out your other devices.
        </p>
      )}

      <Button
        className="w-full"
        variant={sent ? 'secondary' : 'default'}
        disabled={submitting}
        onClick={() => void handleSend()}
      >
        {submitting ? <Spinner data-icon="inline-start" /> : null}
        {sent ? 'Send a new link' : 'Email me a link'}
      </Button>

      <div className="mt-3 text-center">
        <Link
          to="/account"
          className="text-sm font-medium text-muted-foreground transition-colors hover:text-foreground"
        >
          Cancel
        </Link>
      </div>
    </AuthLayout>
  )
}
