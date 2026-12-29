import { describe, expect, it } from 'vitest'

import { classifyAddress } from '../../app/services/address-policy.js'

describe('classifyAddress', () => {
  it.each([
    '52.216.10.20',
    '8.8.8.8',
    '172.15.255.255',
    '172.32.0.1',
    '100.63.255.255',
    '100.128.0.1',
    '2600:1f18::1',
    '2a00:1450:4001:80b::200e',
    '::ffff:52.216.10.20',
    '64:ff9b::34d8:a14',
  ])('treats %s as public', (address) => {
    expect(classifyAddress(address)).toBe('public')
  })

  it.each([
    ['private IPv4', '10.0.0.5'],
    ['private IPv4', '172.16.0.1'],
    ['private IPv4', '172.31.255.255'],
    ['private IPv4', '192.168.1.1'],
    ['carrier-grade NAT', '100.64.0.1'],
    ['IPv4 loopback', '127.0.0.1'],
    ['IPv4 loopback', '127.255.255.254'],
    ['IPv6 loopback', '::1'],
    ['IPv6 unique local', 'fd12:3456:789a::1'],
    ['IPv6 unique local', 'fc00::1'],
    ['IPv4-mapped private', '::ffff:10.0.0.5'],
    ['IPv4-mapped private in hex', '::ffff:a00:5'],
    ['IPv4-mapped loopback', '::ffff:127.0.0.1'],
    ['NAT64 private', '64:ff9b::10.0.0.5'],
    ['6to4 private', '2002:c0a8:101::1'],
  ])('treats a %s address (%s) as private', (_name, address) => {
    expect(classifyAddress(address)).toBe('private')
  })

  it.each([
    ['AWS, GCP, and Azure metadata', '169.254.169.254'],
    ['ECS task metadata', '169.254.170.2'],
    ['Alibaba Cloud metadata', '100.100.100.200'],
    ['AWS metadata over IPv6', 'fd00:ec2::254'],
    ['IPv4 link-local', '169.254.1.1'],
    ['IPv6 link-local', 'fe80::1'],
    ['IPv6 link-local with a zone', 'fe80::1%eth0'],
    ['unspecified IPv4', '0.0.0.0'],
    ['"this network"', '0.1.2.3'],
    ['unspecified IPv6', '::'],
    ['broadcast', '255.255.255.255'],
    ['IPv4 multicast', '224.0.0.1'],
    ['IPv6 multicast', 'ff02::1'],
    ['reserved IPv4', '240.0.0.1'],
    ['documentation IPv4', '192.0.2.10'],
    ['documentation IPv4', '198.51.100.7'],
    ['documentation IPv4', '203.0.113.9'],
    ['documentation IPv6', '2001:db8::1'],
    ['benchmarking IPv4', '198.18.0.1'],
    ['Teredo', '2001:0:4136:e378::1'],
    ['IPv6 site-local', 'fec0::1'],
    ['IPv4-mapped metadata', '::ffff:169.254.169.254'],
    ['IPv4-mapped metadata in hex', '::ffff:a9fe:a9fe'],
    ['IPv4-compatible metadata', '::169.254.169.254'],
    ['NAT64 metadata', '64:ff9b::a9fe:a9fe'],
    ['6to4 metadata', '2002:a9fe:a9fe::1'],
    ['not an IP address', 'rustfs'],
    ['an empty string', ''],
  ])('blocks %s (%s)', (_name, address) => {
    expect(classifyAddress(address)).toBe('blocked')
  })
})
