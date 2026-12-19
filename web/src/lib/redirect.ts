type FromState = {
  from?: { pathname?: string; search?: string; hash?: string }
}

/** Only same-origin paths are followed, so a link cannot send people to another site. */
export function safeRedirectPath(path: string | null | undefined): string | null {
  if (typeof path !== 'string' || !path.startsWith('/') || path.startsWith('//') || path.includes('\\')) {
    return null
  }

  return path
}

/**
 * Where to send someone once they have signed in or registered: the `redirect`
 * query parameter, the page that sent them to sign in, or a chosen paid plan's
 * checkout, falling back to the dashboard.
 */
export function postAuthRedirect(searchParams: URLSearchParams, state: unknown): string {
  const requested = safeRedirectPath(searchParams.get('redirect'))

  if (requested !== null) {
    return requested
  }

  const from = (state as FromState | null)?.from

  if (from?.pathname !== undefined) {
    const path = safeRedirectPath(`${from.pathname}${from.search ?? ''}${from.hash ?? ''}`)

    if (path !== null) {
      return path
    }
  }

  const plan = searchParams.get('plan')

  return plan === 'pro' || plan === 'max' ? `/upgrade/${plan}` : '/dashboard'
}
