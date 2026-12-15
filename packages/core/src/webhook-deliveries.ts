/**
 * Sent only when an admin asks, to check an endpoint receives and verifies deliveries. It is never
 * a subscription: endpoints get it whatever events they chose.
 */
export const WEBHOOK_TEST_EVENT = 'webhook.test';

/** The body of a test delivery. Signed and sent exactly as a real event is. */
export interface WebhookTestEvent {
  /** Unique per test, as a real event's id is. */
  id: string;
  event: typeof WEBHOOK_TEST_EVENT;
  occurredAt: string;
}

/** How long each attempt is kept for the console's delivery log. */
export const WEBHOOK_DELIVERY_LOG_DAYS = 30;

/**
 * Where one event's delivery to one endpoint stands. Its job owns the retries, so this is read from
 * the job's state, never kept separately:
 * - `waiting`: queued, and no attempt made yet. A delivery that stays here means no worker runs.
 * - `delivered`: the endpoint answered 2xx to an attempt.
 * - `retrying`: an attempt failed and the job will try again.
 * - `gave_up`: every attempt the job was allowed failed.
 * - `failed`: an attempt failed and nothing will retry it, as when the endpoint was turned off.
 */
export type WebhookDeliveryState = 'waiting' | 'delivered' | 'retrying' | 'gave_up' | 'failed';

export function webhookDeliveryState(input: {
  /** Attempts made so far, and whether any got a 2xx. */
  attempts: number;
  delivered: boolean;
  /** The job's status, or null when the job is gone or was never recorded. */
  jobStatus: string | null;
}): WebhookDeliveryState {
  if (input.delivered) return 'delivered';
  const pending = input.jobStatus === 'queued' || input.jobStatus === 'running';
  if (pending) return input.attempts === 0 ? 'waiting' : 'retrying';
  if (input.jobStatus === 'failed') return 'gave_up';
  return 'failed';
}

/** One attempt, as the console's delivery log shows it. */
export interface WebhookAttemptView {
  id: string;
  /** Counting from 1. */
  attempt: number;
  ok: boolean;
  httpStatus: number | null;
  durationMs: number | null;
  /** The start of what the endpoint answered, or why nothing came back. */
  response: string;
  at: string;
}

/** One event's delivery to one endpoint, with its attempts newest first. */
export interface WebhookDeliveryView {
  /** The job that delivers it; for an attempt made before jobs were recorded, the attempt's own. */
  id: string;
  webhookId: string;
  event: string;
  eventId: string | null;
  referenceCode: string | null;
  /** Exactly what is signed and sent. */
  body: Record<string, unknown>;
  state: WebhookDeliveryState;
  /** When the next attempt is due, while retrying or waiting. */
  nextAttemptAt: string | null;
  maxAttempts: number;
  attempts: WebhookAttemptView[];
  lastAt: string;
}

export interface WebhookEndpointView {
  id: string;
  url: string;
  events: string[];
  active: boolean;
  createdAt: string;
}

/** GET /api/v1/webhooks: the endpoints, and the latest deliveries to them. */
export interface WebhookSettingsView {
  webhooks: WebhookEndpointView[];
  deliveries: WebhookDeliveryView[];
}
