import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { safeFetch } from '../src/http.ts';
import type { Resolver } from '../src/pinned-request.ts';

// A public-looking host name whose DNS answer points inside: the call must not leave, and when the
// operator allows that network, it must go to the address that was checked. DNS is faked, so the
// suite stays offline; the server is real.

let server: Server;
let port = 0;
const seen: Array<{ host: string | undefined; url: string | undefined; body: string }> = [];
let answer: (req: IncomingMessage, res: ServerResponse) => void = (_req, res) => res.end('ok');

beforeAll(async () => {
  server = createServer((req, res) => {
    let body = '';
    req.on('data', (chunk: Buffer) => (body += chunk.toString()));
    req.on('end', () => {
      seen.push({ host: req.headers.host, url: req.url, body });
      answer(req, res);
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  port = (server.address() as AddressInfo).port;
});

afterAll(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

afterEach(() => {
  delete process.env['OUTBOUND_ALLOWED_NETWORKS'];
  seen.length = 0;
  answer = (_req, res) => res.end('ok');
});

const resolvesTo =
  (...addresses: string[]): Resolver =>
  (_hostname, callback) =>
    callback(
      null,
      addresses.map((address) => ({ address, family: address.includes(':') ? 6 : 4 })),
    );

describe('safeFetch on the network', () => {
  it('refuses a public name that resolves to loopback, before anything is sent', async () => {
    await expect(
      safeFetch(`http://hooks.example.com:${port}/kyc`, { resolve: resolvesTo('127.0.0.1') }),
    ).rejects.toThrow(/Blocked: hooks\.example\.com resolves to a private or internal address/);
    expect(seen).toHaveLength(0);
  });

  it('refuses a name with a public and a private answer', async () => {
    await expect(
      safeFetch(`http://hooks.example.com:${port}/kyc`, { resolve: resolvesTo('93.184.215.14', '10.0.0.1') }),
    ).rejects.toThrow(/Blocked/);
  });

  it('with the network allowed, connects to the address it checked and names the host', async () => {
    process.env['OUTBOUND_ALLOWED_NETWORKS'] = '127.0.0.0/8';
    const res = await safeFetch(`http://hooks.example.com:${port}/kyc`, {
      method: 'POST',
      body: '{"event":"webhook.test"}',
      resolve: resolvesTo('127.0.0.1'),
    });
    expect(res).toMatchObject({ status: 200, ok: true, text: 'ok' });
    expect(seen).toEqual([
      { host: `hooks.example.com:${port}`, url: '/kyc', body: '{"event":"webhook.test"}' },
    ]);
  });

  it('returns a redirect unfollowed when asked to follow none', async () => {
    process.env['OUTBOUND_ALLOWED_NETWORKS'] = '127.0.0.0/8';
    answer = (_req, res) => {
      res.writeHead(302, { Location: `http://127.0.0.1:${port}/elsewhere` });
      res.end();
    };
    const res = await safeFetch(`http://127.0.0.1:${port}/kyc`, {
      method: 'POST',
      body: '{}',
      maxRedirects: 0,
    });
    expect(res).toMatchObject({ status: 302, ok: false });
    expect(seen.map((s) => s.url)).toEqual(['/kyc']);
  });

  it('checks every redirect like the first address', async () => {
    process.env['OUTBOUND_ALLOWED_NETWORKS'] = '127.0.0.0/8';
    answer = (_req, res) => {
      res.writeHead(302, { Location: 'http://169.254.169.254/latest/meta-data' });
      res.end();
    };
    await expect(safeFetch(`http://127.0.0.1:${port}/kyc`)).rejects.toThrow(/Blocked/);
  });

  it('stops reading an answer past its size limit', async () => {
    process.env['OUTBOUND_ALLOWED_NETWORKS'] = '127.0.0.0/8';
    answer = (_req, res) => res.end('x'.repeat(64 * 1024));
    await expect(safeFetch(`http://127.0.0.1:${port}/big`, { maxBytes: 1000 })).rejects.toThrow(/byte limit/);
  });
});
