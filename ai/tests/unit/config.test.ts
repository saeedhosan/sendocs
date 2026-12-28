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

    expect(defaults.retrieval).toEqual({ limit: 8, minSimilarity: 0.7 })

    vi.resetModules()
    vi.stubEnv('AI_MIN_SIMILARITY', '0.45')
    const { default: tuned } = await import('../../config/ai.js')

    expect(tuned.retrieval.minSimilarity).toBe(0.45)
  })

  it('has a price for every default model except the one with no published price', async () => {
    const { default: config } = await import('../../config/ai.js')
    const defaults = Object.entries(config.providers).flatMap(([name, { models }]) => Object.values(models).map((model) => `${name}/${model}`))

    expect(defaults.filter((model) => config.prices[model] === undefined)).toEqual(['opencode/qwen3-embedding-8b'])
  })

  it('reads the budgets, and adds and replaces prices, from the env', async () => {
    const { default: defaults } = await import('../../config/ai.js')
    expect(defaults.budgets).toEqual({ ownerDaily: 1, daily: 10 })

    vi.resetModules()
    vi.stubEnv('AI_OWNER_DAILY_BUDGET_USD', '0.5')
    vi.stubEnv('AI_DAILY_BUDGET_USD', '0')
    vi.stubEnv('AI_MODEL_PRICES', '{"openai/gpt-6-luna":{"inputPerMillion":9,"outputPerMillion":10},"ollama/mine":{"inputPerMillion":0,"outputPerMillion":0}}')
    const { default: config } = await import('../../config/ai.js')

    expect(config.budgets).toEqual({ ownerDaily: 0.5, daily: 0 })
    expect(config.prices).toMatchObject({
      'openai/gpt-6-luna': { inputPerMillion: 9, outputPerMillion: 10 },
      'ollama/mine': { inputPerMillion: 0, outputPerMillion: 0 },
      'openai/text-embedding-3-small': { inputPerMillion: 0.02 },
    })
  })

  it.each([
    ['AI_DAILY_BUDGET_USD', '-1'],
    ['AI_OWNER_DAILY_BUDGET_USD', 'lots'],
    ['AI_MODEL_PRICES', 'not json'],
    ['AI_MODEL_PRICES', '{"openai/x":{"inputPerMillion":1}}'],
    ['AI_MODEL_PRICES', '{"openai/x":{"inputPerMillion":-1,"outputPerMillion":1}}'],
  ])('refuses to start with %s=%s', async (key, value) => {
    vi.stubEnv(key, value)

    await expect(import('../../config/ai.js')).rejects.toThrow(key)
  })
})
