import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { isIP } from 'node:net';
import { mayReachAddress } from './outbound-address.ts';

const DEV_DEFAULT_APP_URL = 'http://localhost:3000';

/**
 * Whether an APP_URL is acceptable in production: https, or plain http on this machine only
 * (localhost or 127.0.0.1), for trying out a local install.
 */
export function isProductionAppUrl(url: string): boolean {
  try {
    const { protocol, hostname } = new URL(url);
    return (
      protocol === 'https:' ||
      (protocol === 'http:' && (hostname === 'localhost' || hostname === '127.0.0.1'))
    );
  } catch {
    return false;
  }
}

/**
 * Single helper for all absolute URLs leaving the server (webhooks, emails,
 * applicant links, redirects). Never reads request host or forwarded headers.
 */
export function appUrl(path = '/', configuredBaseUrl?: string): string {
  const rawBase = configuredBaseUrl ?? process.env['APP_URL'] ?? '';
  const isProd = process.env['APP_ENV'] === 'production' || process.env['NODE_ENV'] === 'production';

  if (!rawBase.trim()) {
    if (isProd) {
      throw new Error('APP_URL must be configured in production.');
    }
    return new URL(path, DEV_DEFAULT_APP_URL).toString();
  }

  const parsedBase = new URL(rawBase);
  if (parsedBase.protocol !== 'http:' && parsedBase.protocol !== 'https:') {
    throw new Error('APP_URL must use http or https.');
  }
  if (isProd && !isProductionAppUrl(rawBase)) {
    throw new Error('APP_URL must use https in production (http://localhost is accepted for a local trial).');
  }
  return new URL(path, parsedBase.origin).toString();
}

const METADATA_HOSTNAMES = new Set(['metadata.google.internal', 'metadata', 'instance-data']);

/**
 * Checks an outbound URL before it is stored or called: http(s), no credentials, and no address it
 * names outright that outbound calls may not reach. A host name is checked again when it is
 * resolved, in safeFetch, since only then are its addresses known.
 */
export function assertSafeOutboundUrl(rawUrl: string): URL {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new Error('Invalid outbound URL.');
  }

  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    throw new Error(`Blocked outbound protocol: ${parsed.protocol}`);
  }
  if (parsed.username || parsed.password) {
    throw new Error('Outbound URLs must not contain embedded credentials.');
  }

  const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (METADATA_HOSTNAMES.has(host)) {
    throw new Error(`Blocked internal outbound host: ${host}`);
  }
  // localhost names are loopback by definition (RFC 6761), whatever a resolver says.
  const loopbackName =
    host === 'localhost' || host.endsWith('.localhost') || host === 'localhost.localdomain';
  const address = loopbackName ? '127.0.0.1' : isIP(host) ? host : null;
  if (address !== null && !mayReachAddress(address)) {
    throw new Error(`Blocked private or loopback address: ${host}`);
  }
  return parsed;
}

export function hashSecret(value: string): string {
  return createHash('sha256').update(value, 'utf8').digest('hex');
}

export function generateOpaqueToken(bytes = 32): string {
  return randomBytes(bytes).toString('base64url');
}

export function generateApiKey(environment: 'live' | 'test' = 'live'): {
  plaintext: string;
  prefix: string;
  hash: string;
} {
  const randomPart = randomBytes(32).toString('base64url');
  const plaintext = `okyc_${environment}_${randomPart}`;
  const prefix = plaintext.slice(0, 18);
  return {
    plaintext,
    prefix,
    hash: hashSecret(plaintext),
  };
}

export function computeAuditHash(prevHash: string, payload: Record<string, unknown>): string {
  const canonical = stableStringify(payload);
  return createHash('sha256').update(`${prevHash}|${canonical}`, 'utf8').digest('hex');
}

export interface AuditChainEntry {
  id: string;
  prevHash: string;
  entryHash: string;
  payload: Record<string, unknown>;
}

export function verifyAuditChain(entries: readonly AuditChainEntry[]): {
  valid: boolean;
  checkedCount: number;
  brokenAtId?: string;
} {
  let expectedPrev = 'GENESIS';
  for (const entry of entries) {
    if (entry.prevHash !== expectedPrev) {
      return { valid: false, checkedCount: entries.indexOf(entry), brokenAtId: entry.id };
    }
    const recomputed = computeAuditHash(entry.prevHash, entry.payload);
    if (recomputed !== entry.entryHash) {
      return { valid: false, checkedCount: entries.indexOf(entry), brokenAtId: entry.id };
    }
    expectedPrev = entry.entryHash;
  }
  return { valid: true, checkedCount: entries.length };
}

export function stableStringify(value: unknown): string {
  if (value === null || typeof value !== 'object') {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map((item) => stableStringify(item)).join(',')}]`;
  }
  const record = value as Record<string, unknown>;
  const keys = Object.keys(record).toSorted();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${stableStringify(record[k])}`).join(',')}}`;
}

export function signWebhookPayload(secret: string, timestampSec: number, rawBody: string): string {
  const signedPayload = `${timestampSec}.${rawBody}`;
  const signature = createHmac('sha256', secret).update(signedPayload, 'utf8').digest('hex');
  return `t=${timestampSec},v1=${signature}`;
}

export function verifyWebhookSignature(
  secret: string,
  signatureHeader: string,
  rawBody: string,
  options: { nowMs?: number; toleranceSeconds?: number } = {},
): { valid: boolean; reason?: string; timestampSec?: number } {
  const tolerance = options.toleranceSeconds ?? 300;
  const nowSec = Math.floor((options.nowMs ?? Date.now()) / 1000);

  const parts = new Map<string, string>();
  for (const segment of signatureHeader.split(',')) {
    const [k, v] = segment.split('=', 2);
    if (k && v) parts.set(k.trim(), v.trim());
  }

  const tsRaw = parts.get('t');
  const providedSig = parts.get('v1');
  if (!tsRaw || !providedSig) {
    return { valid: false, reason: 'Malformed signature header.' };
  }

  const timestampSec = Number.parseInt(tsRaw, 10);
  if (!Number.isFinite(timestampSec)) {
    return { valid: false, reason: 'Invalid webhook timestamp.' };
  }
  if (Math.abs(nowSec - timestampSec) > tolerance) {
    return { valid: false, reason: 'Webhook timestamp outside replay tolerance window.' };
  }

  const expectedSig = createHmac('sha256', secret).update(`${timestampSec}.${rawBody}`, 'utf8').digest('hex');

  const a = Buffer.from(expectedSig, 'hex');
  const b = Buffer.from(providedSig, 'hex');
  if (a.length !== b.length || !timingSafeEqual(a, b)) {
    return { valid: false, reason: 'Webhook signature mismatch.' };
  }
  return { valid: true, timestampSec };
}

const COMMON_BREACHED_PASSWORDS = new Set([
  'password',
  'password1',
  'password123',
  '12345678',
  '123456789',
  '1234567890',
  'qwerty123',
  'qwertyuiop',
  'letmein123',
  'admin123',
  'welcome1',
  'welcome123',
  'iloveyou',
  'changeme',
  'openkyc123',
  'test1234',
  'test1234!',
  'abc12345',
  'passw0rd',
  'p@ssw0rd',
  'trustno1',
  'monkey123',
  'football',
  'baseball',
  'dragon123',
  'sunshine',
  'princess',
  'superman',
]);

export function validatePasswordStrength(password: string): { valid: boolean; reason?: string } {
  if (password.length < 8) {
    return { valid: false, reason: 'Password must be at least 8 characters long.' };
  }
  if (password.length > 128) {
    return { valid: false, reason: 'Password must be at most 128 characters long.' };
  }
  if (COMMON_BREACHED_PASSWORDS.has(password.toLowerCase())) {
    return {
      valid: false,
      reason: 'This password appears on common breach lists. Choose a longer passphrase.',
    };
  }
  return { valid: true };
}

function hasControlOrBidiChars(value: string): boolean {
  for (let i = 0; i < value.length; i++) {
    const code = value.charCodeAt(i);
    if (
      code <= 0x1f ||
      code === 0x7f ||
      code === 0x200e ||
      code === 0x200f ||
      (code >= 0x202a && code <= 0x202e) ||
      (code >= 0x2066 && code <= 0x2069)
    ) {
      return true;
    }
  }
  return false;
}
const URL_OR_EMAIL_IN_NAME = /(https?:\/\/|www\.|@[^\s]+\.[^\s]+)/i;

export function validatePlainTextName(name: string): { valid: boolean; reason?: string } {
  const trimmed = name.trim();
  if (trimmed.length < 1 || trimmed.length > 120) {
    return { valid: false, reason: 'Name must be between 1 and 120 characters.' };
  }
  if (hasControlOrBidiChars(trimmed)) {
    return { valid: false, reason: 'Name contains invisible control or formatting characters.' };
  }
  if (URL_OR_EMAIL_IN_NAME.test(trimmed)) {
    return { valid: false, reason: 'Name must be plain text without links or email addresses.' };
  }
  return { valid: true };
}

const SENSITIVE_LOG_KEYS = new Set([
  'fullName',
  'firstName',
  'lastName',
  'name',
  'email',
  'phone',
  'dateOfBirth',
  'birthDate',
  'address',
  'documentNumber',
  'mrz',
  'password',
  'secret',
  'apiKey',
  'token',
  'authorization',
  'imageBase64',
  'fileContent',
]);

export function sanitizeLogContext(context: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(context)) {
    if (SENSITIVE_LOG_KEYS.has(key)) {
      out[key] = '[REDACTED]';
    } else if (value && typeof value === 'object' && !Array.isArray(value)) {
      out[key] = sanitizeLogContext(value as Record<string, unknown>);
    } else {
      out[key] = value;
    }
  }
  return out;
}
