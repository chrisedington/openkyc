import { afterEach, describe, expect, it } from 'vitest';
import { assertSafeOutboundUrl, mayReachAddress, parseAllowedNetworks } from '../src/index.ts';

const ALLOWED = 'OUTBOUND_ALLOWED_NETWORKS';

afterEach(() => {
  delete process.env[ALLOWED];
});

describe('which addresses outbound calls may reach', () => {
  it.each([
    '8.8.8.8',
    '1.1.1.1',
    '172.32.0.1',
    '100.128.0.1',
    '2606:4700:4700::1111',
    '::ffff:8.8.8.8',
    '64:ff9b::808:808',
  ])('reaches the public address %s', (ip) => {
    expect(mayReachAddress(ip)).toBe(true);
  });

  it.each([
    ['loopback', '127.0.0.1'],
    ['private', '10.1.2.3'],
    ['private', '172.16.0.1'],
    ['private', '172.31.255.255'],
    ['private', '192.168.1.1'],
    ['metadata', '169.254.169.254'],
    ['shared address space', '100.64.0.1'],
    ['this network', '0.0.0.0'],
    ['multicast', '224.0.0.1'],
    ['broadcast', '255.255.255.255'],
    ['benchmarking', '198.18.0.1'],
    ['unspecified', '::'],
    ['loopback', '::1'],
    ['unique local', 'fd00::1'],
    ['link-local', 'fe80::1'],
    ['link-local, end of range', 'febf::1'],
    ['link-local with a zone', 'fe80::1%eth0'],
    ['multicast', 'ff02::1'],
    ['documentation', '2001:db8::1'],
    ['IPv4-mapped loopback', '::ffff:127.0.0.1'],
    ['IPv4-mapped loopback, as the URL parser writes it', '::ffff:7f00:1'],
    ['NAT64 loopback', '64:ff9b::7f00:1'],
    ['NAT64 metadata', '64:ff9b::a9fe:a9fe'],
    ['6to4 loopback', '2002:7f00:1::1'],
    ['not an address', 'hooks.example.com'],
  ])('refuses %s %s', (_kind, ip) => {
    expect(mayReachAddress(ip)).toBe(false);
  });

  it('reaches the private networks an operator allows, but never a metadata service', () => {
    process.env[ALLOWED] = '10.0.0.0/8, 127.0.0.1, 169.254.0.0/16, fd00::/8';
    expect(mayReachAddress('10.1.2.3')).toBe(true);
    expect(mayReachAddress('::ffff:10.1.2.3')).toBe(true);
    expect(mayReachAddress('127.0.0.1')).toBe(true);
    expect(mayReachAddress('127.0.0.2')).toBe(false);
    expect(mayReachAddress('fd00::1')).toBe(true);
    expect(mayReachAddress('169.254.10.1')).toBe(true);
    expect(mayReachAddress('169.254.169.254')).toBe(false);
    expect(mayReachAddress('fd00:ec2::254')).toBe(false);
  });

  it('reaches no private network on a cloud server, whatever the allowlist says', () => {
    process.env[ALLOWED] = '10.0.0.0/8';
    process.env['DEPLOYMENT_MODE'] = 'cloud';
    try {
      expect(mayReachAddress('10.1.2.3')).toBe(false);
      expect(mayReachAddress('93.184.216.34')).toBe(true);
    } finally {
      delete process.env['DEPLOYMENT_MODE'];
    }
    expect(mayReachAddress('10.1.2.3')).toBe(true);
  });

  it('refuses an allowlist it cannot read', () => {
    expect(() => parseAllowedNetworks('banana')).toThrow(/OUTBOUND_ALLOWED_NETWORKS: "banana"/);
    expect(() => parseAllowedNetworks('10.0.0.0/33')).toThrow(/10\.0\.0\.0\/33/);
    expect(() => parseAllowedNetworks(' 10.0.0.0/8 , ::1 ')).not.toThrow();
  });
});

describe('outbound URL check', () => {
  it('refuses addresses written in ways that hide where they go', () => {
    expect(() => assertSafeOutboundUrl('http://[::ffff:127.0.0.1]/')).toThrow(/Blocked/);
    expect(() => assertSafeOutboundUrl('http://0x7f000001/')).toThrow(/Blocked/);
    expect(() => assertSafeOutboundUrl('http://2130706433/')).toThrow(/Blocked/);
    expect(() => assertSafeOutboundUrl('http://app.localhost:8080/')).toThrow(/Blocked/);
    expect(() => assertSafeOutboundUrl('http://metadata.google.internal/')).toThrow(/Blocked/);
  });

  it('accepts host names that only look like private addresses', () => {
    expect(assertSafeOutboundUrl('https://fdic.gov/data').hostname).toBe('fdic.gov');
    expect(assertSafeOutboundUrl('https://fcc.gov/').hostname).toBe('fcc.gov');
    expect(assertSafeOutboundUrl('https://10.example.com/').hostname).toBe('10.example.com');
  });

  it('accepts a private address an operator allows', () => {
    process.env[ALLOWED] = '172.18.0.0/16';
    expect(assertSafeOutboundUrl('http://172.18.0.5:8080/hooks').hostname).toBe('172.18.0.5');
    expect(() => assertSafeOutboundUrl('http://172.19.0.5/')).toThrow(/Blocked/);
  });
});
