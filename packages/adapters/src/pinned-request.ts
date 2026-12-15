import { lookup, type LookupAddress } from 'node:dns';
import http from 'node:http';
import https from 'node:https';
import type { LookupFunction } from 'node:net';
import { mayReachAddress } from '@openkyc/core';

/** Resolves a host name to every address it has. */
export type Resolver = (
  hostname: string,
  callback: (err: NodeJS.ErrnoException | null, addresses: LookupAddress[]) => void,
) => void;

const systemResolver: Resolver = (hostname, callback) => lookup(hostname, { all: true }, callback);

/**
 * A DNS lookup that refuses a host unless every address it resolves to may be reached. The socket
 * connects to an address checked here, so a record that changes between the check and the connect
 * (DNS rebinding) cannot send the call somewhere else.
 */
export function reachableOnlyLookup(resolve: Resolver = systemResolver): LookupFunction {
  return (hostname, options, callback) => {
    resolve(hostname, (err, addresses) => {
      if (err) return callback(err, '', 0);
      if (addresses.length === 0 || !addresses.every((a) => mayReachAddress(a.address))) {
        const refused: NodeJS.ErrnoException = new Error(
          `Blocked: ${hostname} resolves to a private or internal address.`,
        );
        refused.code = 'EADDRBLOCKED';
        return callback(refused, '', 0);
      }
      const usable = options.family ? addresses.filter((a) => a.family === options.family) : addresses;
      const [first] = usable;
      if (!first) {
        const none: NodeJS.ErrnoException = new Error(`${hostname} has no IPv${options.family} address.`);
        none.code = 'ENOTFOUND';
        return callback(none, '', 0);
      }
      if (options.all) callback(null, usable);
      else callback(null, first.address, first.family);
    });
  };
}

export interface PinnedRequestInit {
  method: string;
  headers?: Record<string, string>;
  body?: string;
  signal: AbortSignal;
  /** Bytes of answer read before the call is abandoned. */
  maxBytes: number;
  /** How host names are resolved; the system resolver unless a test gives its own. */
  resolve?: Resolver;
}

const NO_BODY_STATUSES = new Set([204, 205, 304]);

/**
 * One HTTP request, without following redirects, to an address `reachableOnlyLookup` approved.
 * TLS still verifies the certificate against the host name.
 */
export function pinnedRequest(url: URL, init: PinnedRequestInit): Promise<Response> {
  const client = url.protocol === 'https:' ? https : http;
  return new Promise((resolve, reject) => {
    const request = client.request(
      url,
      {
        method: init.method,
        headers: init.headers,
        lookup: reachableOnlyLookup(init.resolve),
        signal: init.signal,
      },
      (response) => {
        const chunks: Buffer[] = [];
        let size = 0;
        response.on('data', (chunk: Buffer) => {
          size += chunk.length;
          if (size > init.maxBytes) {
            response.destroy();
            reject(new Error(`Outbound response exceeded ${init.maxBytes} byte limit.`));
            return;
          }
          chunks.push(chunk);
        });
        response.on('error', reject);
        response.on('end', () => {
          const status = response.statusCode ?? 0;
          if (status < 200 || status > 599) {
            reject(new Error(`Outbound response had an invalid status: ${status}.`));
            return;
          }
          const headers = new Headers();
          for (const [name, value] of Object.entries(response.headers)) {
            for (const v of Array.isArray(value) ? value : value === undefined ? [] : [value]) {
              headers.append(name, v);
            }
          }
          resolve(
            new Response(NO_BODY_STATUSES.has(status) ? null : Buffer.concat(chunks), { status, headers }),
          );
        });
      },
    );
    request.on('error', reject);
    request.end(init.body);
  });
}
