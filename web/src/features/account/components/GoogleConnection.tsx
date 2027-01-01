import { useState } from 'react'
import type { FormEvent } from 'react'
import { useAuth } from '@/app/providers/useAuth'
import { FormField } from '@/components/forms/FormField'
import { GoogleIcon } from '@/components/icons'
import { PasswordInput } from '@/components/PasswordInput'
import { Alert } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Spinner } from '@/components/ui/spinner'
import { authApi } from '@/features/auth/api'
import { ApiError } from '@/lib/api/client'
import { errorMessage, validationErrors } from '@/lib/api/errors'

/**
 * Shows whether Google can sign in to this account, and connects it. The
 * password is asked for first, so a stolen session cannot add a way in.
 */
export function GoogleConnection() {
  const { user } = useAuth()
  const [password, setPassword] = useState('')
  const [passwordError, setPasswordError] = useState<string | undefined>()
  const [formError, setFormError] = useState<string | null>(null)
  const [submitting, setSubmitting] = useState(false)

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setFormError(null)

    if (password === '') {
      setPasswordError('Enter your password.')
      return
    }

    setSubmitting(true)

    try {
      const { authUrl } = await authApi.connectGoogle(password)
      window.sessionStorage.setItem('sendocs.auth.redirect', '/account')
      window.location.assign(authUrl)
    } catch (error) {
      if (error instanceof ApiError && error.code === 'invalid_credentials') {
        setPasswordError('Password is incorrect.')
      } else {
        const fields = validationErrors(error)

        if (fields.password) {
          setPasswordError(fields.password)
        } else {
          setFormError(errorMessage(error))
        }
      }

      setSubmitting(false)
    }
  }

  return (
    <div className="mt-6 rounded-xl border border-border bg-card">
      <div className="border-b border-border px-5 py-4 sm:px-6">
        <h2 className="font-semibold text-foreground">Google sign-in</h2>
        <p className="mt-1 text-sm text-muted-foreground">
          {user?.googleConnected
            ? 'Your Google account can sign in to this account.'
            : 'Connect Google to sign in with either Google or your password.'}
        </p>
      </div>

      {user?.googleConnected ? (
        <p className="flex items-center gap-2 px-5 py-6 text-sm font-medium text-foreground sm:px-6">
          <GoogleIcon size={16} aria-hidden="true" />
          Google is connected
        </p>
      ) : (
        <form onSubmit={handleSubmit} className="space-y-6 px-5 py-6 sm:px-6" noValidate>
          {formError ? (
            <Alert variant="destructive" role="alert">{formError}</Alert>
          ) : null}

          <FormField
            label="Password"
            error={passwordError}
            hint="Enter your password to confirm. The Google address can differ from your login email."
          >
            <PasswordInput
              name="password"
              autoComplete="current-password"
              value={password}
              onChange={(event) => {
                setPassword(event.target.value)
                setPasswordError(undefined)
              }}
            />
          </FormField>

          <div className="flex justify-end border-t border-border pt-5">
            <Button type="submit" variant="outline" disabled={submitting}>
              {submitting ? (
                <Spinner data-icon="inline-start" />
              ) : (
                <GoogleIcon data-icon="inline-start" size={16} />
              )}
              Connect Google
            </Button>
          </div>
        </form>
      )}
    </div>
  )
}
