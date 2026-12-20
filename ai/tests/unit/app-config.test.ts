import { describe, expect, it } from 'vitest'

import { loadAppConfig } from '../../config/app.js'

describe('loadAppConfig', () => {
  it('uses defaults when nothing is set', () => {
    expect(loadAppConfig({})).toEqual({ host: '0.0.0.0', port: 3001, logLevel: 'info' })
  })

  it('reads host, port, and log level from the environment', () => {
    const config = loadAppConfig({ AI_HOST: '127.0.0.1', AI_PORT: '4000', AI_LOG_LEVEL: 'debug' })

    expect(config).toEqual({ host: '127.0.0.1', port: 4000, logLevel: 'debug' })
  })

  it.each(['0', '70000', 'abc', '3.5'])('rejects an invalid port "%s"', (port) => {
    expect(() => loadAppConfig({ AI_PORT: port })).toThrow('AI_PORT')
  })
})
