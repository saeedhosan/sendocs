import { describe, expect, it } from 'vitest'

import { checkUrl } from '../../app/services/downloader.js'
import { ApiError } from '../../app/support/errors.js'

const origins = ['http://rustfs:9000', 'https://sendocs-private.s3.us-east-1.amazonaws.com']

function refusal(url: string): string {
  try {
    checkUrl(url, origins)
  } catch (error) {
    expect(error).toBeInstanceOf(ApiError)
    expect(error).toMatchObject({ code: 'download_refused', status: 422 })

    return (error as ApiError).message
  }

  throw new Error(`${url} was allowed`)
}

describe('checkUrl', () => {
  it.each([
    'http://rustfs:9000/sendocs-private/file?X-Amz-Signature=abc',
    'https://sendocs-private.s3.us-east-1.amazonaws.com/key?X-Amz-Signature=abc',
    'https://sendocs-private.s3.us-east-1.amazonaws.com:443/key',
    'HTTP://RUSTFS:9000/sendocs-private/file',
  ])('allows %s, a trusted origin', (url) => {
    expect(checkUrl(url, origins).href).toBe(new URL(url).href)
  })

  it.each([
    ['another host', 'http://minio:9000/file'],
    ['a look-alike host', 'https://sendocs-private.s3.us-east-1.amazonaws.com.evil.test/key'],
    ['a parent domain', 'https://s3.us-east-1.amazonaws.com/sendocs-private/key'],
    ['another port', 'http://rustfs:9001/file'],
    ['the default port of a host that sets one', 'http://rustfs/file'],
    ['another scheme for the same host', 'https://rustfs:9000/file'],
    ['plain http to an https origin', 'http://sendocs-private.s3.us-east-1.amazonaws.com/key'],
    ['a metadata address', 'http://169.254.169.254/latest/meta-data/'],
    ['a loopback address', 'http://127.0.0.1:9000/file'],
    ['an IPv6 loopback address', 'http://[::1]:9000/file'],
  ])('refuses %s', (_name, url) => {
    expect(refusal(url)).toContain('not a trusted download origin')
  })

  it.each([
    ['a user name', 'http://admin@rustfs:9000/file'],
    ['a user name and password', 'http://admin:secret@rustfs:9000/file'],
    ['an empty user name with a password', 'http://:secret@rustfs:9000/file'],
  ])('refuses %s in the URL, even for a trusted origin', (_name, url) => {
    expect(refusal(url)).toContain('credentials')
  })

  it.each(['file:///etc/passwd', 'ftp://rustfs:9000/file', 'gopher://rustfs:9000/_x', 'data:text/plain,hi'])(
    'refuses the scheme of %s',
    (url) => {
      expect(refusal(url)).toContain('is not allowed')
    },
  )

  it('refuses a value that is not a URL', () => {
    expect(refusal('http://')).toContain('not a valid URL')
  })

  it('refuses everything when no origin is trusted', () => {
    expect(() => checkUrl('http://rustfs:9000/file', [])).toThrow(ApiError)
  })
})
