import { useState } from 'react'
import type { FormEvent } from 'react'
import { FormField } from '@/components/forms/FormField'
import { Alert } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Spinner } from '@/components/ui/spinner'
import { errorMessage, validationErrors } from '@/lib/api/errors'
import { authApi } from '../api'
import { deletionLinkSchema, fieldErrors } from '../schemas'

export function RequestDeletionLink({ email }: { email: string }) {
  const [confirm, setConfirm] = useState('')
  const [error, setError] = useState<string | undefined>()
  const [formError, setFormError] = useState<string | null>(null)
  const [sent, setSent] = useState(false)
  const [submitting, setSubmitting] = useState(false)

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setFormError(null)
    setSent(false)

    const parsed = deletionLinkSchema(email).safeParse({ confirm })

    if (!parsed.success) {
      setError(fieldErrors(parsed.error).confirm)
      return
    }

    setError(undefined)
    setSubmitting(true)

    try {
      await authApi.requestDeletionLink(parsed.data.confirm)
      setSent(true)
    } catch (cause) {
      const fields = validationErrors(cause)

      if (fields.confirm) {
        setError(fields.confirm)
      } else {
        setFormError(errorMessage(cause))
      }
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <form className="flex flex-col gap-4" onSubmit={handleSubmit} noValidate>
      {formError ? <Alert variant="destructive" role="alert">{formError}</Alert> : null}
      {sent ? (
        <Alert role="status">
          We sent a link to {email}. Open it to finish deleting your account.
        </Alert>
      ) : null}

      <FormField
        label="Confirm your email"
        error={error}
        hint={
          <>
            Type <span className="font-medium text-foreground">{email}</span> to
            confirm.
          </>
        }
      >
        <Input
          type="email"
          name="confirm"
          autoComplete="off"
          placeholder={email}
          value={confirm}
          onChange={(event) => {
            setConfirm(event.target.value)
            setError(undefined)
          }}
        />
      </FormField>

      <Button type="submit" variant="destructive" disabled={submitting} className="mt-2 w-full">
        {submitting ? <Spinner data-icon="inline-start" /> : null}
        {sent ? 'Send a new link' : 'Email me a confirmation link'}
      </Button>
    </form>
  )
}
