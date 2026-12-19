import { Navigate, Outlet, useLocation, useSearchParams } from 'react-router-dom'
import { postAuthRedirect } from '../../lib/redirect'
import { useAuth } from '../providers/useAuth'

export function GuestOnly() {
  const { status } = useAuth()
  const location = useLocation()
  const [searchParams] = useSearchParams()

  if (status === 'checking') {
    return null
  }

  if (status === 'authenticated') {
    // Signing in on this page flips the session before the page's own
    // navigation finishes, so this must go to the same place.
    return <Navigate to={postAuthRedirect(searchParams, location.state)} replace />
  }

  return <Outlet />
}
