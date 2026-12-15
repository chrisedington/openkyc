import { createHash } from 'node:crypto';
import type { ConsentNotice } from './consent.ts';

/** The hash an agreement is recorded with: of the notice exactly as the page was sent it. */
export function consentNoticeSha256(notice: ConsentNotice): string {
  return createHash('sha256').update(JSON.stringify(notice)).digest('hex');
}
