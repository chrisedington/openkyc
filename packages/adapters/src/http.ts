import { assertSafeOutboundUrl } from '@openkyc/core';
import { pinnedRequest, type Resolver } from './pinned-request.ts';

export type FetchLike = (url: string, init: RequestInit) => Promise<Response>;

export interface SafeFetchOptions {
  method?: 'GET' | 'POST' | 'PUT' | 'HEAD';
  headers?: Record<string, string>;
  body?: string;
  timeoutMs?: number;
  maxBytes?: number;
  /** Redirects followed, each checked like the first URL. At 0 a redirect is the answer. */
  maxRedirects?: number;
  /** For tests: answers in place of the network, so nothing is resolved or checked past the URL. */
  fetchImpl?: FetchLike;
  /** For tests: how host names resolve on the way to the network. */
  resolve?: Resolver;
}

export interface SafeFetchResponse {
  status: number;
  ok: boolean;
  headers: Headers;
  url: string;
  text: string;
}

/**
 * Outbound HTTP client for addresses someone outside the server chose. Every URL, the first and each
 * redirect's, is checked, and the connection goes only to an address its host resolved to that may
 * be reached: public, or in a network the operator allowed. Never a metadata service.
 */
export async function safeFetch(rawUrl: string, options: SafeFetchOptions = {}): Promise<SafeFetchResponse> {
  const timeoutMs = options.timeoutMs ?? 10_000;
  const maxBytes = options.maxBytes ?? 5 * 1024 * 1024;
  const maxRedirects = options.maxRedirects ?? 3;

  let currentUrl = assertSafeOutboundUrl(rawUrl).toString();

  for (let hop = 0; hop <= maxRedirects; hop++) {
    const signal = AbortSignal.timeout(timeoutMs);
    const method = options.method ?? 'GET';
    const response = options.fetchImpl
      ? await options.fetchImpl(currentUrl, {
          method,
          headers: options.headers,
          body: options.body,
          redirect: 'manual',
          signal,
        })
      : await pinnedRequest(new URL(currentUrl), {
          method,
          headers: options.headers,
          body: options.body,
          signal,
          maxBytes,
          resolve: options.resolve,
        });

    if (response.status >= 300 && response.status < 400 && maxRedirects > 0) {
      const location = response.headers.get('location');
      if (!location) {
        return {
          status: response.status,
          ok: false,
          headers: response.headers,
          url: currentUrl,
          text: '',
        };
      }
      if (hop === maxRedirects) {
        throw new Error('Exceeded maximum safe redirect hops.');
      }
      const nextUrl = new URL(location, currentUrl).toString();
      currentUrl = assertSafeOutboundUrl(nextUrl).toString();
      continue;
    }

    const arrayBuf = await response.arrayBuffer();
    if (arrayBuf.byteLength > maxBytes) {
      throw new Error(`Outbound response exceeded ${maxBytes} byte limit.`);
    }
    const text = new TextDecoder('utf-8').decode(arrayBuf);
    return {
      status: response.status,
      ok: response.ok,
      headers: response.headers,
      url: currentUrl,
      text,
    };
  }

  throw new Error('Failed to resolve outbound request.');
}
