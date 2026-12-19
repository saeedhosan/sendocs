import { describe, expect, it } from 'vitest'
import { postAuthRedirect, safeRedirectPath } from '../../../src/lib/redirect'

describe('safeRedirectPath', () => {
  it('keeps same-origin paths', () => {
    expect(safeRedirectPath('/upgrade/pro?from=/')).toBe('/upgrade/pro?from=/')
  })

  it.each(['https://evil.test', '//evil.test', '/\\evil.test', '', null, undefined])(
    'rejects %s',
    (path) => {
      expect(safeRedirectPath(path)).toBeNull()
    },
  )
})

describe('postAuthRedirect', () => {
  it('prefers the redirect parameter', () => {
    const params = new URLSearchParams({ redirect: '/upgrade/max', plan: 'pro' })

    expect(postAuthRedirect(params, { from: { pathname: '/account' } })).toBe('/upgrade/max')
  })

  it('returns to the page that asked for sign in', () => {
    const state = { from: { pathname: '/upgrade/pro', search: '?from=/plans', hash: '' } }

    expect(postAuthRedirect(new URLSearchParams(), state)).toBe('/upgrade/pro?from=/plans')
  })

  it('opens the chosen paid plan checkout', () => {
    expect(postAuthRedirect(new URLSearchParams({ plan: 'pro' }), null)).toBe('/upgrade/pro')
  })

  it('falls back to the dashboard', () => {
    expect(postAuthRedirect(new URLSearchParams({ redirect: '//evil.test', plan: 'free' }), null)).toBe('/dashboard')
  })
})
