import { describe, expect, it } from 'vitest'
import { isStripeCheckoutUrl, isStripePortalUrl } from '../../../../src/features/account/lib/plans'

describe('isStripeCheckoutUrl', () => {
  it.each([
    ['https://checkout.stripe.com/c/pay/cs_test_1#abc', true],
    ['http://checkout.stripe.com/c/pay/cs_test_1', false],
    ['https://evil.example/c/pay', false],
    ['https://checkout.stripe.com.evil.example/c/pay', false],
    ['https://checkout.stripe.com@evil.example/c/pay', false],
    ['https://user@checkout.stripe.com/c/pay', false],
    ['https://checkout.stripe.com:8443/c/pay', false],
    ['javascript:alert(1)', false],
    ['/account/billing', false],
    ['', false],
  ])('%s is %s', (url, expected) => {
    expect(isStripeCheckoutUrl(url)).toBe(expected)
  })
})

describe('isStripePortalUrl', () => {
  it.each([
    ['https://billing.stripe.com/p/session/test_1', true],
    ['http://billing.stripe.com/p/session/test_1', false],
    ['https://checkout.stripe.com/c/pay/cs_test_1', false],
    ['https://billing.stripe.com.evil.example/p/session', false],
    ['https://billing.stripe.com:8443/p/session', false],
    ['https://user:pass@billing.stripe.com/p/session', false],
  ])('%s is %s', (url, expected) => {
    expect(isStripePortalUrl(url)).toBe(expected)
  })
})
