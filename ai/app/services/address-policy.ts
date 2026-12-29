import { isIP } from 'node:net'

/**
 * Where an IP address points: the public internet, a private network
 * (only allowed when configured), or somewhere a download must never go,
 * such as a cloud metadata service or a link-local address.
 */
export type AddressKind = 'public' | 'private' | 'blocked'

/** A range as its first address's bytes and the prefix length in bits. */
interface Range {
  bytes: number[]
  bits: number
}

function v4Bytes(address: string): number[] {
  return address.split('.').map(Number)
}

/** The 16 bytes of an IPv6 address, including one that ends in IPv4 form. */
function v6Bytes(address: string): number[] {
  let text = address.toLowerCase()
  let tail: number[] = []
  const zone = text.indexOf('%')

  if (zone !== -1) {
    text = text.slice(0, zone)
  }

  const dotted = /(\d+\.\d+\.\d+\.\d+)$/.exec(text)

  if (dotted?.[1] !== undefined) {
    tail = v4Bytes(dotted[1])
    text = text.slice(0, -dotted[1].length) + '0:0'
  }

  const [head = '', rest] = text.split('::')
  const words = (part: string) => (part === '' ? [] : part.split(':').map((word) => parseInt(word, 16)))
  const front = words(head)
  const back = rest === undefined ? [] : words(rest)
  const all = [...front, ...Array<number>(8 - front.length - back.length).fill(0), ...back]
  const bytes = all.flatMap((word) => [word >> 8, word & 0xff])

  if (tail.length === 4) {
    bytes.splice(12, 4, ...tail)
  }

  return bytes
}

function range(cidr: string): Range {
  const [address = '', bits = ''] = cidr.split('/')

  return { bytes: isIP(address) === 4 ? v4Bytes(address) : v6Bytes(address), bits: Number(bits) }
}

function inRange(bytes: number[], { bytes: base, bits }: Range): boolean {
  for (let index = 0; index * 8 < bits; index++) {
    const take = Math.min(8, bits - index * 8)
    const mask = (0xff << (8 - take)) & 0xff

    if (((bytes[index] ?? 0) & mask) !== ((base[index] ?? 0) & mask)) {
      return false
    }
  }

  return true
}

const ranges = (list: string[]) => list.map(range)

/** Never downloaded from, even with private networks allowed. */
const blockedV4 = ranges([
  '0.0.0.0/8', // "this network", including 0.0.0.0
  '169.254.0.0/16', // link-local, including the AWS, GCP, and Azure metadata service at 169.254.169.254
  '100.100.100.200/32', // Alibaba Cloud metadata service
  '192.0.0.0/24', // IETF protocol assignments
  '192.0.2.0/24', // documentation
  '192.88.99.0/24', // 6to4 relay
  '198.18.0.0/15', // benchmarking
  '198.51.100.0/24', // documentation
  '203.0.113.0/24', // documentation
  '224.0.0.0/4', // multicast
  '240.0.0.0/4', // reserved, including the broadcast address
])

/** Only downloaded from when private networks are allowed. */
const privateV4 = ranges([
  '10.0.0.0/8',
  '100.64.0.0/10', // carrier-grade NAT, also used inside some clouds
  '127.0.0.0/8', // loopback
  '172.16.0.0/12',
  '192.168.0.0/16',
])

const blockedV6 = ranges([
  '::/128', // unspecified
  'fd00:ec2::254/128', // AWS metadata service over IPv6
  'fe80::/10', // link-local
  'fec0::/10', // site-local, deprecated
  'ff00::/8', // multicast
  '100::/64', // discard
  '64:ff9b:1::/48', // local-use NAT64
  '2001::/32', // Teredo tunnels, which hide the real address
  '2001:2::/48', // benchmarking
  '2001:db8::/32', // documentation
  '3fff::/20', // documentation
])

const privateV6 = ranges([
  '::1/128', // loopback
  'fc00::/7', // unique local
])

/** IPv6 ranges that carry an IPv4 address, and where its 4 bytes sit. */
const embeddingV4: [Range, number][] = [
  [range('::ffff:0:0/96'), 12], // IPv4-mapped
  [range('::/96'), 12], // IPv4-compatible, deprecated
  [range('64:ff9b::/96'), 12], // NAT64
  [range('2002::/16'), 2], // 6to4
]

function classifyV4(bytes: number[]): AddressKind {
  if (blockedV4.some((r) => inRange(bytes, r))) {
    return 'blocked'
  }

  return privateV4.some((r) => inRange(bytes, r)) ? 'private' : 'public'
}

/**
 * Classify one IP address, as DNS returns it or as written in a URL. An
 * IPv6 address that carries an IPv4 address (mapped, NAT64, 6to4) is
 * judged by that IPv4 address, so ::ffff:169.254.169.254 stays blocked.
 * Anything that is not an IP address is blocked.
 */
export function classifyAddress(address: string): AddressKind {
  const version = isIP(address.split('%')[0] ?? '')

  if (version === 4) {
    return classifyV4(v4Bytes(address))
  }

  if (version !== 6) {
    return 'blocked'
  }

  const bytes = v6Bytes(address)

  if (blockedV6.some((r) => inRange(bytes, r))) {
    return 'blocked'
  }

  if (privateV6.some((r) => inRange(bytes, r))) {
    return 'private'
  }

  for (const [embedding, offset] of embeddingV4) {
    if (inRange(bytes, embedding)) {
      return classifyV4(bytes.slice(offset, offset + 4))
    }
  }

  return 'public'
}
