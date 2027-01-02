import { Link, useSearchParams } from 'react-router-dom'
import { useAuth } from '../../../app/providers/useAuth'
import { AlertIcon } from '../../../components/icons'
import { AuthLayout } from '../../../layouts/AuthLayout'
import { ConfirmDeletion } from '../components/ConfirmDeletion'
import { RequestDeletionLink } from '../components/RequestDeletionLink'
import { app } from '../../../config/app'

/**
 * Account deletion, confirmed through an emailed link. Opening the link only
 * shows the final button, because email scanners open links too.
 */
export function DeleteAccountPage() {
  const { user } = useAuth()
  const [searchParams] = useSearchParams()
  const token = searchParams.get('token') ?? ''

  return (
    <AuthLayout headerAction={{ label: 'Back to account', to: '/dashboard' }}>
      <div className="mb-6">
        <h1 className="mb-2 text-2xl leading-8 font-semibold tracking-[-0.025em] text-foreground">Delete account</h1>
        <p className="text-sm leading-5 text-muted-foreground">
          Permanently close your {app.name} account.
        </p>
      </div>

      <div className="mb-6 p-4 bg-danger-surface border border-danger-border rounded-[10px] text-xs leading-[1.375rem] text-danger-text">
        <div className="flex items-start gap-1.5 mb-1 font-semibold text-danger-text">
          <AlertIcon size={16} aria-hidden="true" />
          This cannot be undone.
        </div>
        Deleting your account removes the account and everything it owns - every
        document request and uploaded file.
        <span className="block mt-1 text-muted-foreground">
          Stored files are removed afterwards by a cleanup job. We keep your name,
          email, Free request count, and deletion date for 12 months to prevent
          abuse of the Free plan.
          See our{' '}
          <Link to="/privacy" className="underline">Privacy Policy</Link>.
        </span>
      </div>

      {token === '' ? (
        <RequestDeletionLink email={user?.email ?? ''} />
      ) : (
        <ConfirmDeletion token={token} />
      )}

      <div className="mt-3 text-center">
        <Link
          to="/dashboard"
          className="text-primary hover:text-primary/80 transition-colors"
        >
          Cancel
        </Link>
      </div>
    </AuthLayout>
  )
}
