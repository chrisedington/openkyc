import type { Context } from 'hono';
import { publicCaseStatus, type CaseActionResponse, type CaseState } from '@openkyc/core';

/** A refusal's HTTP status. Anything not listed conflicts with the case's current state: 409. */
const STATUS: Partial<Record<string, 400 | 403 | 404>> = {
  not_found: 404,
  api_decisions_off: 403,
  api_approvals_off: 403,
  missing_decider: 400,
  missing_reason: 400,
  missing_decline_reason: 400,
  invalid_requested_steps: 400,
};
const VALIDATION = new Set([
  'missing_decider',
  'missing_reason',
  'missing_decline_reason',
  'invalid_requested_steps',
]);

/**
 * How a refused case action reads to a client: an HTTP status and a stable code to branch on.
 * `rename` gives a route's own name for a generic code.
 */
export function refusalResponse(
  c: Context,
  refusal: { code: string; message: string },
  rename: Partial<Record<string, string>> = {},
) {
  const error = VALIDATION.has(refusal.code) ? 'validation_error' : (rename[refusal.code] ?? refusal.code);
  return c.json({ error, message: refusal.message }, STATUS[refusal.code] ?? 409);
}

/** The answer to an action that moved a case, or its refusal. */
export function actionResponse(
  c: Context,
  outcome: { ok: true; state: CaseState } | { ok: false; code: string; message: string },
  rename: Partial<Record<string, string>> = {},
) {
  if (!outcome.ok) return refusalResponse(c, outcome, rename);
  const body: CaseActionResponse = { status: publicCaseStatus(outcome.state), state: outcome.state };
  return c.json(body);
}
