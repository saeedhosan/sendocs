export type AuthUser = {
  id: string
  name: string
  email: string
  emailVerifiedAt: string | null
  /** False for an owner who signed up with Google and never created a password. */
  hasPassword: boolean
  /** Whether a Google account can sign in to this account. */
  googleConnected: boolean
  /** OAuth callback only; never persisted in browser storage. */
  pictureUrl?: string | null
}

/** The payload returned by register, login, password reset, and session. */
export type SessionPayload = {
  user: AuthUser
  csrfToken: string
  expiresAt: string
}

export type LoginInput = {
  email: string
  password: string
  remember?: boolean
}

export type RegisterInput = {
  name: string
  email: string
  password: string
}

export type UpdateAccountInput = {
  name: string
}

export type ChangePasswordInput = {
  currentPassword: string
  password: string
}

export type ResetPasswordInput = {
  token: string
  password: string
}

export type DeleteAccountInput = {
  /** From the emailed link. */
  token: string
}
