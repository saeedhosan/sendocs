import { useState } from 'react'
import type { FormEvent } from 'react'
import { LockKeyhole } from 'lucide-react'
import { useAuth } from '../../../app/providers/useAuth'
import { FormField } from '../../../components/forms/FormField'
import { Alert } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Spinner } from '@/components/ui/spinner'
import { ApiError } from '../../../lib/api/client'
import { errorMessage, validationErrors } from '../../../lib/api/errors'
import { AccountNavigation } from '../components/AccountNavigation'
import { GoogleConnection } from '../components/GoogleConnection'
import { ProfileAvatar } from '../components/ProfileAvatar'

export function AccountPage() {
  const { user, updateAccount } = useAuth()
  const [name, setName] = useState(user?.name ?? '')
  const [nameError, setNameError] = useState<string | undefined>()
  const [formError, setFormError] = useState<string | null>(null)
  const [success, setSuccess] = useState(false)
  const [submitting, setSubmitting] = useState(false)

  const hasChanges = name.trim() !== (user?.name ?? '')
  const canSave = hasChanges && name.trim().length > 0 && name.trim().length <= 120

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setNameError(undefined)
    setFormError(null)
    setSuccess(false)

    const nextName = name.trim()

    if (!nextName) {
      setNameError('Enter your name.')
      return
    }

    if (nextName.length > 120) {
      setNameError('Your name must be 120 characters or fewer.')
      return
    }

    setSubmitting(true)

    try {
      await updateAccount({ name: nextName })
      setName(nextName)
      setSuccess(true)
    } catch (error) {
      const fields = validationErrors(error)

      if (fields.name) {
        setNameError(fields.name)
      } else if (error instanceof ApiError && error.status === 429) {
        setFormError('You have made too many changes. Please wait and try again.')
      } else {
        setFormError(errorMessage(error))
      }
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <div className="mx-auto w-full max-w-5xl pb-12">
      <div className="mb-8">
        <h1 className="text-2xl font-semibold tracking-tight text-foreground">Account</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          Manage your personal information.
        </p>
      </div>

      <div className="grid gap-8 md:grid-cols-[220px_minmax(0,1fr)]">
        <AccountNavigation />

        <section className="min-w-0">
          <div className="rounded-xl border border-border bg-card">
            <div className="border-b border-border px-5 py-4 sm:px-6">
              <h2 className="font-semibold text-foreground">Profile</h2>
              <p className="mt-1 text-sm text-muted-foreground">
                Your name and profile picture are visible on your account.
              </p>
            </div>

            <form onSubmit={handleSubmit} className="space-y-6 px-5 py-6 sm:px-6" noValidate>
              <div className="flex items-center gap-4">
                <ProfileAvatar
                  name={user?.name ?? 'Account'}
                  pictureUrl={user?.pictureUrl}
                />
                <div className="min-w-0">
                  <p className="text-sm font-medium text-foreground">Profile picture</p>
                  <p className="mt-1 text-xs text-muted-foreground">
                    Your Google profile picture, or an avatar generated from your name.
                  </p>
                </div>
              </div>

              {formError ? (
                <Alert variant="destructive" role="alert">{formError}</Alert>
              ) : null}
              {success ? (
                <Alert role="status">Your profile has been updated.</Alert>
              ) : null}

              <FormField label="Full name" error={nameError}>
                <Input
                  name="name"
                  autoComplete="name"
                  maxLength={120}
                  value={name}
                  onChange={(event) => {
                    setName(event.target.value)
                    setNameError(undefined)
                    setFormError(null)
                    setSuccess(false)
                  }}
                />
              </FormField>

              <FormField
                label="Email address"
                labelAction={<LockKeyhole className="size-4 text-muted-foreground" aria-hidden="true" />}
                hint="Your email address is used for signing in and cannot be changed here."
              >
                <Input
                  type="email"
                  value={user?.email ?? ''}
                  disabled
                  aria-label="Email address"
                />
              </FormField>

              <div className="flex justify-end border-t border-border pt-5">
                <Button type="submit" disabled={!canSave || submitting}>
                  {submitting ? <Spinner data-icon="inline-start" /> : null}
                  {submitting ? 'Saving…' : 'Update profile'}
                </Button>
              </div>
            </form>
          </div>

          <GoogleConnection />
        </section>
      </div>
    </div>
  )
}
