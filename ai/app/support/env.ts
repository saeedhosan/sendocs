/**
 * Read an environment variable, cast to the type of its default value,
 * like Laravel's env() helper. Unset or empty values return the default.
 */
export function env(key: string, fallback: string): string
export function env(key: string, fallback: number): number
export function env(key: string, fallback: boolean): boolean
export function env(key: string, fallback: string | number | boolean): string | number | boolean {
  const value = process.env[key]

  if (value === undefined || value === '') {
    return fallback
  }

  if (typeof fallback === 'boolean') {
    const normalized = value.toLowerCase()

    if (normalized === 'true' || normalized === '1') {
      return true
    }

    if (normalized === 'false' || normalized === '0') {
      return false
    }

    throw new Error(`${key} must be true or false, got "${value}"`)
  }

  if (typeof fallback === 'number') {
    const number = Number(value)

    if (!Number.isFinite(number)) {
      throw new Error(`${key} must be a number, got "${value}"`)
    }

    return number
  }

  return value
}
