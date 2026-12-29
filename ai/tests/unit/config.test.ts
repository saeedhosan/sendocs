import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

describe('config', () => {
  beforeEach(() => {
    vi.resetModules()
  })

  afterEach(() => {
    vi.unstubAllEnvs()
  })

  it('reads the shared keys and its own keys', async () => {
    vi.stubEnv('APP_ENV', 'local')
    vi.stubEnv('APP_DEBUG', 'true')
    vi.stubEnv('AI_PORT', '4000')

    const { default: app } = await import('../../config/app.js')

    expect(app).toMatchObject({ env: 'local', debug: true, port: 4000 })
  })

  it('defaults to production settings', async () => {
    vi.stubEnv('APP_ENV', '')
    vi.stubEnv('APP_DEBUG', '')
    vi.stubEnv('AI_HOST', '')
    vi.stubEnv('AI_PORT', '')

    const { default: app } = await import('../../config/app.js')

    expect(app).toMatchObject({ env: 'production', debug: false, host: '0.0.0.0', port: 3001 })
  })

  it.each([
    ['debug', 'debug'],
    ['warning', 'warn'],
    ['critical', 'fatal'],
  ])('maps the Laravel log level "%s" to "%s"', async (level, expected) => {
    vi.stubEnv('LOG_LEVEL', level)

    const { default: logging } = await import('../../config/logging.js')

    expect(logging.level).toBe(expected)
  })

  it('rejects an unknown log level', async () => {
    vi.stubEnv('LOG_LEVEL', 'loud')

    await expect(import('../../config/logging.js')).rejects.toThrow('LOG_LEVEL')
  })

  it('keeps the top 8 hits above a similarity floor that the env can tune', async () => {
    vi.stubEnv('AI_MIN_SIMILARITY', '')
    const { default: defaults } = await import('../../config/ai.js')

    expect(defaults.retrieval).toEqual({
      limit: 8,
      minSimilarity: 0.7,
      mode: 'hybrid',
      candidates: 20,
      vectorWeight: 1,
      lexicalWeight: 1,
      rrfK: 60,
      minLexicalMatch: 0.5,
    })

    vi.resetModules()
    vi.stubEnv('AI_MIN_SIMILARITY', '0.45')
    const { default: tuned } = await import('../../config/ai.js')

    expect(tuned.retrieval.minSimilarity).toBe(0.45)
  })

  it('lets the env tune hybrid retrieval', async () => {
    vi.stubEnv('AI_RETRIEVAL_MODE', 'vector')
    vi.stubEnv('AI_RETRIEVAL_CANDIDATES', '40')
    vi.stubEnv('AI_RETRIEVAL_VECTOR_WEIGHT', '1.5')
    vi.stubEnv('AI_RETRIEVAL_LEXICAL_WEIGHT', '0')
    vi.stubEnv('AI_RETRIEVAL_RRF_K', '10')
    vi.stubEnv('AI_MIN_LEXICAL_MATCH', '0.75')
    const { default: tuned } = await import('../../config/ai.js')

    expect(tuned.retrieval).toMatchObject({ mode: 'vector', candidates: 40, vectorWeight: 1.5, lexicalWeight: 0, rrfK: 10, minLexicalMatch: 0.75 })
  })

  it.each(['0', '1'])('accepts AI_MIN_LEXICAL_MATCH=%s', async (value) => {
    vi.stubEnv('AI_MIN_LEXICAL_MATCH', value)
    const { default: tuned } = await import('../../config/ai.js')

    expect(tuned.retrieval.minLexicalMatch).toBe(Number(value))
  })

  it.each([
    ['AI_RETRIEVAL_MODE', 'keyword'],
    ['AI_RETRIEVAL_CANDIDATES', '0'],
    ['AI_RETRIEVAL_CANDIDATES', '2.5'],
    ['AI_RETRIEVAL_LEXICAL_WEIGHT', '-1'],
    ['AI_RETRIEVAL_RRF_K', '-60'],
    ['AI_MIN_LEXICAL_MATCH', '1.5'],
    ['AI_MIN_LEXICAL_MATCH', '-0.1'],
  ])('rejects %s=%s', async (key, value) => {
    vi.stubEnv(key, value)

    await expect(import('../../config/ai.js')).rejects.toThrow(key)
  })

  it('trusts only the compose storage origin by default', async () => {
    vi.stubEnv('AI_DOWNLOAD_ORIGINS', '')
    const { default: downloads } = await import('../../config/downloads.js')

    expect(downloads.origins).toEqual(['http://rustfs:9000'])
  })

  it('reads a list of trusted origins and normalizes them', async () => {
    vi.stubEnv('AI_DOWNLOAD_ORIGINS', ' https://Bucket.S3.amazonaws.com:443 , http://rustfs:9000 ')
    const { default: downloads } = await import('../../config/downloads.js')

    expect(downloads.origins).toEqual(['https://bucket.s3.amazonaws.com', 'http://rustfs:9000'])
  })

  it.each([
    ['not a URL', 'rustfs'],
    ['another scheme', 'ftp://rustfs:21'],
    ['a path', 'http://rustfs:9000/sendocs-private'],
    ['credentials', 'http://admin:secret@rustfs:9000'],
    ['a query', 'http://rustfs:9000?x=1'],
  ])('rejects an origin with %s', async (_name, value) => {
    vi.stubEnv('AI_DOWNLOAD_ORIGINS', value)

    await expect(import('../../config/downloads.js')).rejects.toThrow('AI_DOWNLOAD_ORIGINS')
  })
})
