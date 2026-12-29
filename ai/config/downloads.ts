import { env } from '../app/support/env.js'

/** Parse one trusted origin, such as "https://bucket.s3.amazonaws.com". */
function origin(value: string): string {
  let url: URL

  try {
    url = new URL(value)
  } catch {
    throw new Error(`AI_DOWNLOAD_ORIGINS must list origins like https://storage.example.com, got "${value}"`)
  }

  if (url.protocol !== 'https:' && url.protocol !== 'http:') {
    throw new Error(`AI_DOWNLOAD_ORIGINS allows only http and https origins, got "${value}"`)
  }

  if (url.username !== '' || url.password !== '' || url.pathname !== '/' || url.search !== '' || url.hash !== '') {
    throw new Error(`AI_DOWNLOAD_ORIGINS takes only scheme, host, and port, got "${value}"`)
  }

  return url.origin
}

function origins(value: string): string[] {
  return value
    .split(',')
    .map((entry) => entry.trim())
    .filter((entry) => entry !== '')
    .map(origin)
}

export default {
  /*
  |--------------------------------------------------------------------------
  | Trusted Download Origins
  |--------------------------------------------------------------------------
  |
  | The only places the service downloads files from: a comma-separated
  | list of origins (scheme, host, and port), such as the storage
  | endpoint the API signs URLs against (AWS_ENDPOINT), or the bucket's
  | virtual-hosted origin on AWS, like
  | https://sendocs-private.s3.us-east-1.amazonaws.com. A URL must match
  | one exactly, so any other scheme, host, or port is refused. The
  | default is the compose storage service.
  |
  */

  origins: origins(env('AI_DOWNLOAD_ORIGINS', 'http://rustfs:9000')),

  /*
  |--------------------------------------------------------------------------
  | Private Networks
  |--------------------------------------------------------------------------
  |
  | Before each download the host is resolved, and every address it
  | resolves to is checked. Private and loopback addresses (10/8,
  | 172.16/12, 192.168/16, 100.64/10, 127/8, ::1, fc00::/7) are refused
  | unless this is true, which a storage service on the same private
  | network needs, like rustfs in compose. Link-local, cloud metadata,
  | multicast, and reserved addresses are always refused.
  |
  */

  allowPrivateNetworks: env('AI_DOWNLOAD_ALLOW_PRIVATE_NETWORKS', false),
}
