const DEFAULT_PORT = 3001

function readPort(value: string | undefined): number {
  if (value === undefined || value === '') {
    return DEFAULT_PORT
  }

  const port = Number(value)

  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error(`AI_PORT must be an integer from 1 to 65535, got "${value}"`)
  }

  return port
}

export interface AppConfig {
  host: string
  port: number
  logLevel: string
}

export function loadAppConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  return {
    host: env['AI_HOST'] ?? '0.0.0.0',
    port: readPort(env['AI_PORT']),
    logLevel: env['AI_LOG_LEVEL'] ?? 'info',
  }
}
