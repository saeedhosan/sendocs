/**
 * Where an app's redirect URI leads, in words an owner can check. The API only
 * registers HTTPS addresses, plain HTTP on the owner's own computer, and the
 * schemes of known desktop apps.
 * registers HTTPS addresses, plain HTTP on the owner's own computer, and the schemes of known desktop apps.
 */
export function redirectLabel(redirectUri: string): string {
  const { protocol, host } = new URL(redirectUri)

  if (protocol === 'https:') {
    return host
  }

  return protocol === 'http:' ? 'an app on this computer' : `the ${protocol.slice(0, -1)} app on this computer`
}
