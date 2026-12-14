import { assertSafeOutboundUrl } from '@openkyc/core';

export interface SafeFetchOptions {
  method?: 'GET' | 'POST' | 'PUT' | 'HEAD';
  headers?: Record<string, string>;
  body?: string;
  timeoutMs?: number;
  maxBytes?: number;
  maxRedirects?: number;
  fetchImpl?: typeof fetch;
}

export interface SafeFetchResponse {
  status: number;
  ok: boolean;
  headers: Headers;
  url: string;
  text: string;
}

/**
 * Outbound HTTP client that blocks SSRF targets (private, loopback, link-local,
 * cloud metadata hosts) on both the initial request and every redirect hop.
 */
export async function safeFetch(rawUrl: string, options: SafeFetchOptions = {}): Promise<SafeFetchResponse> {
  const fetchImpl = options.fetchImpl ?? fetch;
  const timeoutMs = options.timeoutMs ?? 10_000;
  const maxBytes = options.maxBytes ?? 5 * 1024 * 1024;
  const maxRedirects = options.maxRedirects ?? 3;

  let currentUrl = assertSafeOutboundUrl(rawUrl).toString();

  for (let hop = 0; hop <= maxRedirects; hop++) {
    const response = await fetchImpl(currentUrl, {
      method: options.method ?? 'GET',
      headers: options.headers,
      body: options.body,
      redirect: 'manual',
      signal: AbortSignal.timeout(timeoutMs),
    });

    if (response.status >= 300 && response.status < 400) {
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
