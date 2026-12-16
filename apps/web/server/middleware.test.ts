import { Hono } from 'hono';
import { describe, expect, it } from 'vitest';
import { createRateLimiter, createWindowCounter, rateLimitKey } from './middleware.ts';

describe('rate limiting', () => {
  it('groups IPv6 clients by /64 and keeps IPv4 addresses whole', () => {
    expect(rateLimitKey('203.0.113.7')).toBe('203.0.113.7');
    expect(rateLimitKey('2001:db8:1:2:aaaa::1')).toBe('2001:db8:1:2::/64');
    expect(rateLimitKey('2001:db8:1:2:bbbb:cccc:dddd:eeee')).toBe('2001:db8:1:2::/64');
    expect(rateLimitKey('2001:db8::1')).toBe('2001:db8:0:0::/64');
    expect(rateLimitKey('2001:DB8::1')).toBe('2001:db8:0:0::/64');
    // Dual-stack servers report IPv4 clients as IPv4-mapped IPv6; each must keep its own key.
    expect(rateLimitKey('::ffff:203.0.113.7')).toBe('203.0.113.7');
    expect(rateLimitKey('::ffff:198.51.100.9')).toBe('198.51.100.9');
    expect(rateLimitKey('::1')).toBe('0:0:0:0::/64');
    // Different spellings of one address share a key.
    expect(rateLimitKey('2001:0DB8:0001:0002::5')).toBe('2001:db8:1:2::/64');
    expect(rateLimitKey('[2001:db8:1:2::5]:443')).toBe('2001:db8:1:2::/64');
    expect(rateLimitKey('fe80::1%eth0')).toBe('fe80:0:0:0::/64');
    expect(rateLimitKey('203.0.113.7:51234')).toBe('203.0.113.7');
    expect(rateLimitKey('unknown')).toBe('invalid');
    expect(rateLimitKey('not an address')).toBe('invalid');
  });

  it('counts each client separately and trusts forwarded addresses only from configured hops', async () => {
    const app = new Hono();
    const limit = createRateLimiter({ trustProxyHops: 1 });
    app.get('/x', limit({ name: 'x', max: 2, windowMs: 60_000 }), (c) => c.text('ok'));

    const from = (chain: string) => app.request('/x', { headers: { 'X-Forwarded-For': chain } });
    expect((await from('198.51.100.1')).status).toBe(200);
    expect((await from('198.51.100.1')).status).toBe(200);
    expect((await from('198.51.100.1')).status).toBe(429);
    // A client cannot escape by prepending its own entries; the proxy's entry is the last one.
    expect((await from('10.0.0.1, 198.51.100.1')).status).toBe(429);
    expect((await from('198.51.100.2')).status).toBe(200);
  });
});

describe('window counter', () => {
  it('keeps a key that reached its limit, however many new keys arrive', () => {
    const count = createWindowCounter({ max: 2, windowMs: 60_000, capacity: 3 });
    count('held');
    count('held');
    for (let i = 0; i < 10; i++) count(`new-${i}`);
    expect(count('held').allowed).toBe(false);
  });

  it('bounds held-back keys too, dropping the one held back longest', () => {
    const count = createWindowCounter({ max: 1, windowMs: 60_000, capacity: 2 });
    count('a');
    count('b');
    count('c');
    expect(count('b').allowed).toBe(false);
    expect(count('c').allowed).toBe(false);
    // Only past `capacity` held-back keys does one go: the first, whose count starts again.
    expect(count('a').allowed).toBe(true);
  });
});
