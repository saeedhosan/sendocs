import { afterEach, describe, expect, it, vi } from 'vitest'

import { checkHost, checkUrl, download, useResolver } from '../../app/services/downloader.js'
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

describe('checkHost', () => {
  const resolveTo = (...addresses: string[]) => {
    const resolve = vi.fn(() => Promise.resolve(addresses))
    useResolver(resolve)

    return resolve
  }

  const check = (url: string, allowPrivate = false) => checkHost(new URL(url), allowPrivate)

  it('allows a host that resolves only to public addresses', async () => {
    const resolve = resolveTo('52.216.10.20', '2600:1f18::1')

    await expect(check('https://sendocs-private.s3.us-east-1.amazonaws.com/key')).resolves.toBeUndefined()
    expect(resolve).toHaveBeenCalledWith('sendocs-private.s3.us-east-1.amazonaws.com')
  })

  it.each([
    ['the metadata service', '169.254.169.254'],
    ['IPv6 metadata', 'fd00:ec2::254'],
    ['IPv6 link-local', 'fe80::1'],
    ['IPv4-mapped metadata', '::ffff:169.254.169.254'],
  ])('refuses a host that resolves to %s, even with private networks allowed', async (_name, address) => {
    resolveTo(address)

    await expect(check('http://rustfs:9000/file', true)).rejects.toMatchObject({
      code: 'download_refused',
      message: expect.stringContaining('blocked address') as string,
    })
  })

  it.each(['10.0.0.5', '172.18.0.4', '127.0.0.1', '::1', 'fd12::1'])(
    'refuses a host that resolves to private %s unless private networks are allowed',
    async (address) => {
      resolveTo(address)

      await expect(check('http://rustfs:9000/file')).rejects.toMatchObject({
        code: 'download_refused',
        message: expect.stringContaining('private address') as string,
      })
      await expect(check('http://rustfs:9000/file', true)).resolves.toBeUndefined()
    },
  )

  it('refuses a host if any one of its addresses is bad, since the fetch may use any of them', async () => {
    // A rebinding-style answer: one good address next to an internal one.
    resolveTo('52.216.10.20', '169.254.169.254')

    await expect(check('http://rustfs:9000/file', true)).rejects.toMatchObject({ code: 'download_refused' })
  })

  it('resolves the host again on every download, so an earlier answer is not reused', async () => {
    const resolve = resolveTo('52.216.10.20')
    await check('http://rustfs:9000/file')
    resolveTo('10.0.0.5')

    await expect(check('http://rustfs:9000/file')).rejects.toMatchObject({ code: 'download_refused' })
    expect(resolve).toHaveBeenCalledTimes(1)
  })

  it.each([
    ['IPv4', 'http://169.254.169.254/latest/meta-data/'],
    ['IPv6', 'http://[fd00:ec2::254]/latest/meta-data/'],
    ['IPv4-mapped IPv6', 'http://[::ffff:a9fe:a9fe]/'],
  ])('checks an %s address in the URL without DNS', async (_name, url) => {
    const resolve = resolveTo('52.216.10.20')

    await expect(check(url, true)).rejects.toMatchObject({ code: 'download_refused' })
    expect(resolve).not.toHaveBeenCalled()
  })

  it('answers 502 when the host does not resolve, so the API retries', async () => {
    useResolver(() => Promise.reject(new Error('getaddrinfo ENOTFOUND rustfs')))

    await expect(check('http://rustfs:9000/file')).rejects.toMatchObject({ code: 'download_failed', status: 502 })
  })

  it('answers 502 when the host resolves to no address', async () => {
    resolveTo()

    await expect(check('http://rustfs:9000/file')).rejects.toMatchObject({ code: 'download_failed', status: 502 })
  })
})

describe('download', () => {
  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  it('checks the resolved addresses before it fetches', async () => {
    useResolver(() => Promise.resolve(['169.254.169.254']))
    const fetch = vi.fn(() => Promise.resolve(new Response('text')))
    vi.stubGlobal('fetch', fetch)

    await expect(download('http://rustfs:9000/file', 1024)).rejects.toMatchObject({ code: 'download_refused' })
    expect(fetch).not.toHaveBeenCalled()
  })

  it('gives up when storage stops sending the body', async () => {
    vi.useFakeTimers()
    let cancelled = false
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new TextEncoder().encode('first part'))
      },
      cancel() {
        cancelled = true
      },
    })
    vi.stubGlobal('fetch', () => Promise.resolve(new Response(stream)))

    const result = download('http://rustfs:9000/file', 1024)
    const settled = expect(result).rejects.toMatchObject({ code: 'download_failed', status: 502 })
    await vi.advanceTimersByTimeAsync(15_000)

    await settled
    expect(cancelled).toBe(true)
  })

  it('keeps reading while each part arrives within the read timeout', async () => {
    vi.useFakeTimers()
    const encoder = new TextEncoder()
    let sent = 0
    const stream = new ReadableStream<Uint8Array>({
      async pull(controller) {
        await new Promise((resolve) => setTimeout(resolve, 10_000))
        sent++
        controller.enqueue(encoder.encode('part '))

        if (sent === 3) {
          controller.close()
        }
      },
    })
    vi.stubGlobal('fetch', () => Promise.resolve(new Response(stream)))

    const result = download('http://rustfs:9000/file', 1024)
    await vi.advanceTimersByTimeAsync(30_000)

    expect(new TextDecoder().decode(await result)).toBe('part part part ')
  })
})
