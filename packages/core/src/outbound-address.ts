import { BlockList, isIP } from 'node:net';

// Which addresses an outbound call (a webhook, a registry, a business's website) may connect to.
// See docs/decisions/0024-outbound-address-checks.md.

type Family = 'ipv4' | 'ipv6';

function blockListOf(ranges: ReadonlyArray<readonly [string, number, Family]>): BlockList {
  const list = new BlockList();
  for (const [network, prefix, family] of ranges) list.addSubnet(network, prefix, family);
  return list;
}

/** Cloud metadata services. Never reachable, whatever the operator allows. */
const METADATA = blockListOf([
  ['169.254.169.254', 32, 'ipv4'],
  ['169.254.170.2', 32, 'ipv4'],
  ['100.100.100.200', 32, 'ipv4'],
  ['fd00:ec2::254', 128, 'ipv6'],
]);

/**
 * Everything that is not the public internet: private, loopback, link-local, shared, reserved,
 * documentation and multicast ranges. IPv4-mapped IPv6 addresses are checked against the IPv4 rules.
 */
const NOT_PUBLIC = blockListOf([
  ['0.0.0.0', 8, 'ipv4'],
  ['10.0.0.0', 8, 'ipv4'],
  ['100.64.0.0', 10, 'ipv4'],
  ['127.0.0.0', 8, 'ipv4'],
  ['169.254.0.0', 16, 'ipv4'],
  ['172.16.0.0', 12, 'ipv4'],
  ['192.0.0.0', 24, 'ipv4'],
  ['192.0.2.0', 24, 'ipv4'],
  ['192.88.99.0', 24, 'ipv4'],
  ['192.168.0.0', 16, 'ipv4'],
  ['198.18.0.0', 15, 'ipv4'],
  ['198.51.100.0', 24, 'ipv4'],
  ['203.0.113.0', 24, 'ipv4'],
  ['224.0.0.0', 4, 'ipv4'],
  ['240.0.0.0', 4, 'ipv4'],
  ['::', 96, 'ipv6'],
  ['100::', 64, 'ipv6'],
  ['2001::', 32, 'ipv6'],
  ['2001:db8::', 32, 'ipv6'],
  ['64:ff9b:1::', 48, 'ipv6'],
  ['fc00::', 7, 'ipv6'],
  ['fe80::', 10, 'ipv6'],
  ['fec0::', 10, 'ipv6'],
  ['ff00::', 8, 'ipv6'],
]);

const hexGroups = (part: string | undefined) =>
  part ? part.split(':').map((g) => Number.parseInt(g, 16)) : [];
const dottedQuad = (hi: number, lo: number) => `${hi >> 8}.${hi & 255}.${lo >> 8}.${lo & 255}`;

/** The eight 16-bit groups of an IPv6 address, or null when it is not one. */
function ipv6Groups(address: string): number[] | null {
  let text = address.toLowerCase();
  const dotted = /(\d+)\.(\d+)\.(\d+)\.(\d+)$/.exec(text);
  if (dotted) {
    const [a, b, c, d] = dotted.slice(1).map(Number) as [number, number, number, number];
    text = `${text.slice(0, dotted.index)}${((a << 8) | b).toString(16)}:${((c << 8) | d).toString(16)}`;
  }
  const halves = text.split('::');
  if (halves.length > 2) return null;
  const head = hexGroups(halves[0]);
  const tail = hexGroups(halves[1]);
  const gap = halves.length === 2 ? 8 - head.length - tail.length : 0;
  const groups = [...head, ...Array.from({ length: Math.max(gap, 0) }, () => 0), ...tail];
  return groups.length === 8 && groups.every((g) => g >= 0 && g <= 0xffff) ? groups : null;
}

/** The IPv4 address inside a NAT64 (64:ff9b::/96) or 6to4 (2002::/16) address. */
function embeddedIpv4(address: string): string | null {
  const g = ipv6Groups(address);
  if (!g) return null;
  if (g[0] === 0x64 && g[1] === 0xff9b && g.slice(2, 6).every((x) => x === 0)) {
    return dottedQuad(g[6] ?? 0, g[7] ?? 0);
  }
  if (g[0] === 0x2002) return dottedQuad(g[1] ?? 0, g[2] ?? 0);
  return null;
}

/**
 * Parses `OUTBOUND_ALLOWED_NETWORKS`: addresses or CIDR ranges, comma-separated, that outbound calls
 * may reach though they are not public. Throws on an entry it cannot read, so a typo fails at boot.
 */
export function parseAllowedNetworks(raw: string): BlockList {
  const list = new BlockList();
  for (const entry of raw
    .split(',')
    .map((e) => e.trim())
    .filter(Boolean)) {
    const [address = '', bits] = entry.split('/');
    const family = isIP(address);
    const max = family === 4 ? 32 : 128;
    const prefix = bits === undefined ? max : Number(bits);
    if (!family || !Number.isInteger(prefix) || prefix < 0 || prefix > max) {
      throw new Error(`OUTBOUND_ALLOWED_NETWORKS: "${entry}" is not an address or a CIDR range.`);
    }
    list.addSubnet(address, prefix, family === 4 ? 'ipv4' : 'ipv6');
  }
  return list;
}

let allowedRaw: string | null = null;
let allowed = new BlockList();
function allowedNetworks(): BlockList {
  // On a cloud server every workspace's webhooks would reach them, so none is allowed whatever the
  // setting says. The web server refuses to start with one; this holds in the worker as well.
  const raw =
    process.env['DEPLOYMENT_MODE'] === 'cloud' ? '' : (process.env['OUTBOUND_ALLOWED_NETWORKS'] ?? '');
  if (raw !== allowedRaw) {
    allowed = parseAllowedNetworks(raw);
    allowedRaw = raw;
  }
  return allowed;
}

/**
 * Whether an outbound call may connect to this IP address: a public one, or one in a network the
 * operator allowed. A metadata service never.
 */
export function mayReachAddress(ip: string): boolean {
  const address = ip.replace(/%.*$/, '');
  const version = isIP(address);
  if (!version) return false;
  const family: Family = version === 4 ? 'ipv4' : 'ipv6';
  if (METADATA.check(address, family)) return false;
  const carried = family === 'ipv6' ? embeddedIpv4(address) : null;
  if (carried) return mayReachAddress(carried);
  return !NOT_PUBLIC.check(address, family) || allowedNetworks().check(address, family);
}
