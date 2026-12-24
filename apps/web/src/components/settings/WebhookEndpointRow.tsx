import type { WebhookDeliveryView, WebhookEndpointView } from '@openkyc/core/browser';
import { Loader2, Send, Trash2 } from 'lucide-react';
import { useEffect, useState } from 'react';
import { apiFetch } from '../../lib/api.ts';
import { formatMoment, timeAgo } from '../../lib/time.ts';
import { usePolling } from '../../lib/use-live-refresh.ts';
import { ConfirmAction } from '../ConfirmAction.tsx';
import { attempt, failureWords } from './failures.ts';
import { BTN_SECONDARY, InlineError } from './ui.tsx';
import { attemptSummary, stateLabel } from './WebhookDeliveryLog.tsx';

/** How long a test waits for the worker before saying it has not been sent. */
const TEST_WAIT_MS = 20_000;

/** One endpoint: where it is, how its last delivery went, a test event, and its removal. */
export function WebhookEndpointRow(props: {
  endpoint: WebhookEndpointView;
  deliveries: WebhookDeliveryView[];
  stepUpOk: boolean;
  onStepUpNeeded: () => void;
  onChanged: () => void;
}) {
  const { endpoint, onChanged, onStepUpNeeded } = props;
  const [test, setTest] = useState<{ jobId: string; timedOut: boolean } | null>(null);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState('');
  const mine = props.deliveries.filter((d) => d.webhookId === endpoint.id);
  const last = mine.find((d) => d.state !== 'waiting');
  const testResult = test ? props.deliveries.find((d) => d.id === test.jobId) : undefined;
  const testDone = testResult !== undefined && testResult.state !== 'waiting';

  // While a test waits for the worker, look again every second; stop after a while and say why.
  const waiting = test !== null && !testDone && !test.timedOut;
  usePolling(onChanged, waiting ? 1000 : undefined);
  useEffect(() => {
    if (!test || testDone || test.timedOut) return;
    const stop = window.setTimeout(() => setTest({ ...test, timedOut: true }), TEST_WAIT_MS);
    return () => window.clearTimeout(stop);
  }, [test, testDone]);

  const sendTest = async () => {
    setSending(true);
    setError('');
    try {
      const { id } = await apiFetch<{ id: string }>(`/api/v1/webhooks/${endpoint.id}/test`, {
        method: 'POST',
      });
      setTest({ jobId: id, timedOut: false });
      onChanged();
    } catch (e) {
      setError(failureWords(e, 'The test was not sent. Try again.'));
    } finally {
      setSending(false);
    }
  };

  const remove = async () => {
    if (!props.stepUpOk) {
      onStepUpNeeded();
      throw new Error('Confirm it is you first, at the top of this page.');
    }
    await attempt(
      () => apiFetch(`/api/v1/webhooks/${endpoint.id}`, { method: 'DELETE' }),
      'It was not removed. Try again.',
      onStepUpNeeded,
    );
    onChanged();
  };

  const testing = sending || waiting;
  return (
    <li className="space-y-2.5 p-5" data-testid={`webhook-row-${endpoint.id}`}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 flex-1 basis-64">
          <p className="font-mono text-[12.5px] break-all text-ink-950">{endpoint.url}</p>
          <p className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-[12px] text-ink-500">
            <span className="rounded-md bg-surface-2 px-1.5 py-0.5 font-mono text-[11px] text-ink-700">
              {endpoint.events.join(', ')}
            </span>
            {last ? (
              <span
                className="inline-flex items-center gap-1.5"
                title={formatMoment(last.lastAt)}
                data-testid={`webhook-health-${endpoint.id}`}
              >
                <span
                  className={`size-1.5 shrink-0 rounded-full ${last.state === 'delivered' ? 'bg-approved' : last.state === 'retrying' ? 'bg-review' : 'bg-declined'}`}
                  aria-hidden
                />
                {stateLabel(last)} {timeAgo(last.lastAt)}
                {last.attempts[0] && ` · ${attemptSummary(last.attempts[0])}`}
              </span>
            ) : (
              <span data-testid={`webhook-health-${endpoint.id}`}>Nothing sent yet</span>
            )}
          </p>
        </div>
        <div className="ml-auto flex flex-wrap items-center justify-end gap-1.5">
          <button
            type="button"
            onClick={() => void sendTest()}
            disabled={testing}
            aria-busy={testing}
            data-testid={`webhook-test-${endpoint.id}`}
            className={BTN_SECONDARY}
          >
            {testing ? (
              <Loader2 size={13} className="animate-spin" aria-hidden />
            ) : (
              <Send size={13} aria-hidden />
            )}
            Send test event
          </button>
          <ConfirmAction
            ariaLabel={`Remove ${endpoint.url}`}
            question="Stop sending events here?"
            confirmLabel="Remove"
            busyLabel="Removing…"
            keepLabel="Keep it"
            run={remove}
            testId={`webhook-remove-${endpoint.id}`}
            triggerClassName="flex size-9 items-center justify-center text-ink-500 hover:bg-declined-soft hover:text-declined"
          >
            <Trash2 size={14} aria-hidden />
          </ConfirmAction>
        </div>
      </div>

      {test && (
        <p role="status" className="fade-in text-[12.5px]" data-testid={`webhook-test-result-${endpoint.id}`}>
          {testDone && testResult ? (
            <span className={testResult.state === 'delivered' ? 'text-approved' : 'text-declined'}>
              {testResult.state === 'delivered' ? 'Test delivered' : 'Test failed'}
              {testResult.attempts[0] && `: ${attemptSummary(testResult.attempts[0])}`}. Its details are in
              the log below.
            </span>
          ) : test.timedOut ? (
            <span className="text-review">
              Not sent yet. The worker sends deliveries: check it is running, then look at the log below.
            </span>
          ) : (
            <span className="text-ink-500">Sending a signed test event…</span>
          )}
        </p>
      )}
      {error && <InlineError testId={`webhook-row-error-${endpoint.id}`}>{error}</InlineError>}
    </li>
  );
}
