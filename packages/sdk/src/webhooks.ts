import { verifyWebhookSignature, type CaseStatusChangedEvent } from '@openkyc/core';

/** A webhook that did not come from your OpenKYC instance, or came too late. Answer it with 401. */
export class OpenKYCWebhookError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'OpenKYCWebhookError';
  }
}

/**
 * Checks a delivery's `X-OpenKYC-Signature` against the raw body, then parses it. Pass the body
 * exactly as received: parsing and re-serialising it changes the bytes the signature covers.
 */
export function verifyWebhook(
  rawBody: string,
  signatureHeader: string | null | undefined,
  secret: string,
  options: { toleranceSeconds?: number; nowMs?: number } = {},
): CaseStatusChangedEvent {
  const check = verifyWebhookSignature(secret, signatureHeader ?? '', rawBody, options);
  if (!check.valid) throw new OpenKYCWebhookError(check.reason ?? 'Webhook signature is not valid.');
  return JSON.parse(rawBody) as CaseStatusChangedEvent;
}
