import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useAuth } from '@/app/providers/useAuth'
import { TrashIcon } from '@/components/icons'
import { Alert } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Spinner } from '@/components/ui/spinner'
import { ApiError } from '@/lib/api/client'
import { errorMessage } from '@/lib/api/errors'

export function ConfirmDeletion({ token }: { token: string }) {
  const { deleteAccount } = useAuth()
  const navigate = useNavigate()
  const [formError, setFormError] = useState<string | null>(null)
  const [invalidLink, setInvalidLink] = useState(false)
  const [submitting, setSubmitting] = useState(false)

  async function handleDelete() {
    setFormError(null)
    setSubmitting(true)

    try {
      await deleteAccount({ token })
      navigate('/login', { replace: true })
    } catch (error) {
      if (error instanceof ApiError && error.code === 'invalid_token') {
        setInvalidLink(true)
      } else {
        setFormError(errorMessage(error))
      }
    } finally {
      setSubmitting(false)
    }
  }

  if (invalidLink) {
    return (
      <>
        <Alert variant="destructive" role="alert" className="mb-4">
          This link has expired or has already been used. Your account was not
          deleted.
        </Alert>
        <Button
          className="w-full"
          onClick={() => navigate('/settings/delete', { replace: true })}
        >
          Request a new link
        </Button>
      </>
    )
  }

  return (
    <>
      {formError ? (
        <Alert variant="destructive" role="alert" className="mb-4">{formError}</Alert>
      ) : null}
      <Button
        variant="destructive"
        className="w-full"
        disabled={submitting}
        onClick={() => void handleDelete()}
      >
        {submitting ? (
          <Spinner data-icon="inline-start" />
        ) : (
          <TrashIcon data-icon="inline-start" size={16} />
        )}
        Delete account
      </Button>
    </>
  )
}
