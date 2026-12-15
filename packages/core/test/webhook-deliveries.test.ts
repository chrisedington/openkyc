import { describe, expect, it } from 'vitest';
import { webhookDeliveryState } from '../src/webhook-deliveries.ts';

describe('webhook delivery state', () => {
  it('is delivered once any attempt got a 2xx, whatever the job says', () => {
    for (const jobStatus of ['queued', 'running', 'completed', 'failed', null]) {
      expect(webhookDeliveryState({ attempts: 2, delivered: true, jobStatus })).toBe('delivered');
    }
  });

  it('waits while the job is queued and nothing has been tried', () => {
    expect(webhookDeliveryState({ attempts: 0, delivered: false, jobStatus: 'queued' })).toBe('waiting');
    expect(webhookDeliveryState({ attempts: 0, delivered: false, jobStatus: 'running' })).toBe('waiting');
  });

  it('follows the job once an attempt has failed', () => {
    expect(webhookDeliveryState({ attempts: 1, delivered: false, jobStatus: 'queued' })).toBe('retrying');
    expect(webhookDeliveryState({ attempts: 3, delivered: false, jobStatus: 'running' })).toBe('retrying');
    expect(webhookDeliveryState({ attempts: 30, delivered: false, jobStatus: 'failed' })).toBe('gave_up');
  });

  it('is failed when no job will try again', () => {
    expect(webhookDeliveryState({ attempts: 1, delivered: false, jobStatus: 'completed' })).toBe('failed');
    expect(webhookDeliveryState({ attempts: 1, delivered: false, jobStatus: null })).toBe('failed');
  });
});
