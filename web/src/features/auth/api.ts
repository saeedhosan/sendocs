import { apiRequest } from '../../lib/api/client'
import type {
  ChangePasswordInput,
  DeleteAccountInput,
  LoginInput,
  RegisterInput,
  ResetPasswordInput,
  SessionPayload,
  UpdateAccountInput,
} from './types'

export type VerifyEmailResult = {
  emailVerifiedAt: string
}

/**
 * Thin wrappers over the documented owner-auth operations.
 * No business rules live here; only the HTTP shape.
 */
export const authApi = {
  register(input: RegisterInput): Promise<SessionPayload> {
    return apiRequest<SessionPayload>('/auth/register', {
      method: 'POST',
      body: input,
    })
  },

  login(input: LoginInput): Promise<SessionPayload> {
    return apiRequest<SessionPayload>('/auth/login', {
      method: 'POST',
      body: input,
    })
  },

  logout(): Promise<void> {
    return apiRequest<void>('/auth/logout', { method: 'POST' })
  },

  forgotPassword(email: string): Promise<void> {
    return apiRequest<void>('/auth/password/forgot', {
      method: 'POST',
      body: { email },
    })
  },

  resetPassword(input: ResetPasswordInput): Promise<SessionPayload> {
    return apiRequest<SessionPayload>('/auth/password/reset', {
      method: 'POST',
      body: input,
    })
  },

  changePassword(input: ChangePasswordInput): Promise<void> {
    return apiRequest<void>('/auth/password/change', {
      method: 'POST',
      body: input,
    })
  },

  updateAccount(input: UpdateAccountInput): Promise<SessionPayload> {
    return apiRequest<SessionPayload>('/account', {
      method: 'PATCH',
      body: input,
    })
  },

  verifyEmail(token: string, signal?: AbortSignal): Promise<VerifyEmailResult> {
    return apiRequest<VerifyEmailResult>(
      `/auth/email/verify?token=${encodeURIComponent(token)}`,
      { signal },
    )
  },

  resendVerification(): Promise<void> {
    return apiRequest<void>('/auth/email/resend', { method: 'POST' })
  },

  googleAuthUrl(): Promise<{ authUrl: string }> {
    return apiRequest<{ authUrl: string }>('/auth/oauth/google')
  },

  connectGoogle(password: string): Promise<{ authUrl: string }> {
    return apiRequest<{ authUrl: string }>('/auth/oauth/google/connect', {
      method: 'POST',
      body: { password },
    })
  },

  googleCallback(
    code: string,
    state: string,
    signal?: AbortSignal,
  ): Promise<SessionPayload> {
    const params = new URLSearchParams({ code, state })

    return apiRequest<SessionPayload>(
      `/auth/oauth/google/callback?${params.toString()}`,
      { signal },
    )
  },

  requestDeletionLink(confirm: string): Promise<void> {
    return apiRequest<void>('/auth/account/deletion-link', {
      method: 'POST',
      body: { confirm },
    })
  },

  deleteAccount(input: DeleteAccountInput): Promise<void> {
    return apiRequest<void>('/auth/account', {
      method: 'DELETE',
      body: input,
    })
  },

  session(): Promise<SessionPayload> {
    return apiRequest<SessionPayload>('/auth/session')
  },
}
