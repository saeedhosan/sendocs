import { env } from '../app/support/env.js'

/*
|--------------------------------------------------------------------------
| Log Levels
|--------------------------------------------------------------------------
|
| LOG_LEVEL is shared with the API, which uses Laravel's level names. They
| are mapped here to the names the Fastify logger (pino) understands.
|
*/

const levels: Record<string, string> = {
  debug: 'debug',
  info: 'info',
  notice: 'info',
  warning: 'warn',
  error: 'error',
  critical: 'fatal',
  alert: 'fatal',
  emergency: 'fatal',
}

function toLoggerLevel(level: string): string {
  const mapped = levels[level.toLowerCase()]

  if (mapped === undefined) {
    throw new Error(`LOG_LEVEL must be one of ${Object.keys(levels).join(', ')}, got "${level}"`)
  }

  return mapped
}

export default {
  /*
  |--------------------------------------------------------------------------
  | Log Level
  |--------------------------------------------------------------------------
  |
  | The lowest level that is written to the logs. Logs never carry
  | questions, answers, chunk text, or signed URLs.
  |
  */

  level: toLoggerLevel(env('LOG_LEVEL', 'info')),
}
