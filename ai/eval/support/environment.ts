import { randomBytes } from 'node:crypto'

/**
 * Never connect a run to a developer or production database: use one in
 * memory. Call it before anything loads the service's config.
 */
export function useMemoryDatabase(env: NodeJS.ProcessEnv): void {
  env['AI_DB_CONNECTION'] = 'pglite'
  env['AI_DB_PGLITE_DATA_DIR'] = 'memory://'
  // Its in-memory data is thrown away, so a fresh key per run is enough.
  env['AI_ENCRYPTION_KEY'] = randomBytes(32).toString('base64')
}

/** Stop before a run with real models whose API key is missing. A local Ollama needs none. */
export function requireKeys(env: NodeJS.ProcessEnv, ...providers: string[]): void {
  const missing = [...new Set(providers)]
    .filter((provider) => provider !== 'ollama')
    .map((provider) => `${provider.toUpperCase()}_API_KEY`)
    .filter((key) => !env[key])
  if (missing.length > 0) throw new Error(`Set ${missing.join(' and ')}, or choose a provider you have a key for.`)
}
