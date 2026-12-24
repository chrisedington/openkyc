import type {
  WebhookAttemptView,
  WebhookDeliveryState,
  WebhookDeliveryView,
  WebhookEndpointView,
} from '@openkyc/core/browser';
import { Check, ChevronDown, Loader2, RefreshCw, RotateCcw, Send } from 'lucide-react';
import { useState } from 'react';
import { apiFetch } from '../../lib/api.ts';
import { plural } from '../../lib/text.ts';
import { formatClock, formatMoment, timeAgo } from '../../lib/time.ts';
import { CopyButton } from '../CopyButton.tsx';
import { EmptyState } from '../States.tsx';
import { failureWords } from './failures.ts';
import { BTN_SECONDARY, HINT, InlineError } from './ui.tsx';

export const STATE_COPY: Record<WebhookDeliveryState, { label: string; tone: string }> = {
  delivered: { label: 'Delivered', tone: 'bg-approved-soft text-approved' },
  retrying: { label: 'Retrying', tone: 'bg-review-soft text-review' },
  gave_up: { label: 'Gave up', tone: 'bg-declined-soft text-declined' },
  failed: { label: 'Failed', tone: 'bg-declined-soft text-declined' },
  waiting: { label: 'Waiting', tone: 'bg-ink-100 text-ink-600' },
};

/** A test is tried once, so for it "gave up" is just "failed". */
export const stateLabel = (d: WebhookDeliveryView) =>
  d.state === 'gave_up' && d.maxAttempts === 1 ? STATE_COPY.failed.label : STATE_COPY[d.state].label;

/** Why an attempt got no answer, in words; the raw message is shown under it. */
export function noAnswerReason(response: string): string {
  if (/blocked/i.test(response)) return 'Blocked: the address is private or internal';
  if (/ENOTFOUND|getaddrinfo|resolve|DNS|Unable to connect/i.test(response))
    return 'Couldn’t reach the address';
  if (/timed? ?out|timeout|abort/i.test(response)) return 'No answer within 8 seconds';
  if (/refused/i.test(response)) return 'The connection was refused';
  if (/certificate|SSL|TLS/i.test(response)) return 'Its certificate wasn’t accepted';
  return 'Couldn’t connect';
}

/** "500 · 120 ms", or why nothing came back. */
export function attemptSummary(a: WebhookAttemptView): string {
  if (a.httpStatus === null) return noAnswerReason(a.response);
  if (a.httpStatus >= 300 && a.httpStatus < 400) {
    return `${a.httpStatus} · Redirected: register the final address`;
  }
  return a.durationMs === null ? String(a.httpStatus) : `${a.httpStatus} · ${a.durationMs} ms`;
}

/** Where a delivery stands, as a sentence. */
function stateSentence(d: WebhookDeliveryView): string {
  const tries = d.attempts.length;
  switch (d.state) {
    case 'delivered': {
      const ok = d.attempts.find((a) => a.ok);
      return `Delivered on attempt ${ok?.attempt ?? tries}${d.maxAttempts > 1 ? ` of ${d.maxAttempts}` : ''}.`;
    }
    case 'retrying':
      return `Attempt ${d.attempts[0]?.attempt ?? tries} of ${d.maxAttempts} failed.${d.nextAttemptAt ? ` Next try at ${formatClock(d.nextAttemptAt)}.` : ''}`;
    case 'gave_up':
      return d.maxAttempts > 1
        ? `Gave up after ${plural(d.attempts[0]?.attempt ?? tries, 'attempt', 'attempts')}.`
        : 'It was tried once, as tests are, and failed.';
    case 'failed':
      return 'It failed, and nothing is retrying it.';
    case 'waiting':
      return 'Waiting to be sent. The worker sends deliveries; if this stays, check it is running.';
  }
}

const isFailure = (d: WebhookDeliveryView) => d.state !== 'delivered' && d.state !== 'waiting';

/**
 * Every recent delivery, newest first. A row opens in place to show its attempts, what was sent
 * and what came back, and to send it again.
 */
export function WebhookDeliveryLog(props: {
  deliveries: WebhookDeliveryView[];
  endpoints: WebhookEndpointView[];
  refreshing: boolean;
  onRefresh: () => void;
}) {
  const [filter, setFilter] = useState<'all' | 'failed'>('all');
  const [open, setOpen] = useState<string | null>(null);
  const hostOf = (webhookId: string) => {
    const url = props.endpoints.find((e) => e.id === webhookId)?.url;
    return url ? new URL(url).host : 'Removed endpoint';
  };
  const shown = filter === 'all' ? props.deliveries : props.deliveries.filter(isFailure);

  return (
    <section className="surface-card min-w-0" data-testid="delivery-log">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border p-5">
        <div className="min-w-0">
          <h2 className="text-[14px] font-semibold text-ink-950">Recent deliveries</h2>
          <p className="body-pretty mt-1 text-[12.5px] leading-relaxed text-ink-500">
            The last 50, kept for 30 days. Failed deliveries are retried for about a day.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <div
            className="flex rounded-xl border border-border bg-white p-0.5 text-[12.5px]"
            role="group"
            aria-label="Show"
          >
            {(['all', 'failed'] as const).map((f) => (
              <button
                key={f}
                type="button"
                onClick={() => setFilter(f)}
                aria-pressed={filter === f}
                data-testid={`deliveries-filter-${f}`}
                className={`rounded-[10px] px-3 py-1.5 font-medium transition-colors duration-150 ${
                  filter === f
                    ? 'bg-ink-950 text-white shadow-sm'
                    : 'text-ink-600 hover:bg-ink-50 hover:text-ink-950'
                }`}
              >
                {f === 'all' ? 'All' : 'Failed'}
              </button>
            ))}
          </div>
          <button
            type="button"
            onClick={props.onRefresh}
            aria-label="Refresh the deliveries"
            title="Refresh"
            data-testid="deliveries-refresh"
            className="btn-press flex size-9 items-center justify-center rounded-xl border border-border bg-white text-ink-600 hover:border-border-strong hover:bg-ink-50 hover:text-ink-950"
          >
            <RefreshCw size={14} className={props.refreshing ? 'animate-spin' : ''} aria-hidden />
          </button>
        </div>
      </div>

      {shown.length === 0 ? (
        filter === 'failed' ? (
          <EmptyState icon={Check} title="No failed deliveries" testId="deliveries-empty">
            Every recent delivery reached its endpoint, or is still on its way.
          </EmptyState>
        ) : (
          <EmptyState icon={Send} title="Nothing sent yet" testId="deliveries-empty">
            Each time a case changes status, its delivery shows here with what your endpoint answered.
            {props.endpoints.length > 0
              ? ' Send a test event above to try one now.'
              : ' Add an endpoint above to start.'}
          </EmptyState>
        )
      ) : (
        <ul className="divide-y divide-border">
          {shown.map((d) => (
            <DeliveryRow
              key={d.id}
              delivery={d}
              host={hostOf(d.webhookId)}
              open={open === d.id}
              onToggle={() => setOpen(open === d.id ? null : d.id)}
              onResent={props.onRefresh}
            />
          ))}
        </ul>
      )}
    </section>
  );
}

function DeliveryRow(props: {
  delivery: WebhookDeliveryView;
  host: string;
  open: boolean;
  onToggle: () => void;
  onResent: () => void;
}) {
  const d = props.delivery;
  const copy = STATE_COPY[d.state];
  const [latest] = d.attempts;
  const detailId = `delivery-detail-${d.id}`;

  return (
    <li data-testid={`delivery-row-${d.id}`}>
      <button
        type="button"
        onClick={props.onToggle}
        aria-expanded={props.open}
        aria-controls={detailId}
        className="grid w-full grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-x-3 gap-y-0.5 px-5 py-3 text-left transition-colors duration-150 hover:bg-surface-2 sm:grid-cols-[96px_minmax(0,1fr)_minmax(0,0.8fr)_auto]"
      >
        <span
          className={`inline-flex w-fit items-center rounded-full px-2 py-0.5 text-[11.5px] font-medium ${copy.tone}`}
          data-testid={`delivery-state-${d.id}`}
        >
          {stateLabel(d)}
        </span>
        <span className="min-w-0">
          <span className="block truncate font-mono text-[12.5px] text-ink-950">{d.event}</span>
          <span className="block truncate text-[12px] text-ink-500">
            {d.referenceCode ?? (d.event === 'webhook.test' ? 'Test event' : '—')}
            <span className="sm:hidden"> · {props.host}</span>
          </span>
        </span>
        <span className="hidden min-w-0 sm:block">
          <span className="block truncate text-[12.5px] text-ink-700">{props.host}</span>
          <span className="block truncate text-[12px] text-ink-500">
            {latest ? attemptSummary(latest) : 'Not tried yet'}
          </span>
        </span>
        <span className="flex items-center gap-2 text-[12px] whitespace-nowrap text-ink-500">
          <time dateTime={d.lastAt} title={formatMoment(d.lastAt)}>
            {timeAgo(d.lastAt)}
          </time>
          <ChevronDown
            size={14}
            className={`transition-transform ${props.open ? 'rotate-180' : ''}`}
            aria-hidden
          />
        </span>
      </button>
      {props.open && <DeliveryDetail id={detailId} delivery={d} onResent={props.onResent} />}
    </li>
  );
}

function DeliveryDetail(props: { id: string; delivery: WebhookDeliveryView; onResent: () => void }) {
  const d = props.delivery;
  const [sending, setSending] = useState(false);
  const [error, setError] = useState('');
  const [sentAgain, setSentAgain] = useState(false);
  const body = JSON.stringify(d.body, null, 2);
  const canResend = d.state !== 'retrying' && d.state !== 'waiting';

  const resend = async () => {
    setSending(true);
    setError('');
    setSentAgain(false);
    try {
      await apiFetch(`/api/v1/webhooks/deliveries/${d.id}/resend`, { method: 'POST' });
      setSentAgain(true);
      props.onResent();
    } catch (e) {
      setError(failureWords(e, 'It was not sent again. Try once more.'));
    } finally {
      setSending(false);
    }
  };

  return (
    <div id={props.id} className="fade-in space-y-4 bg-surface-2 px-5 pt-1 pb-5" data-testid={props.id}>
      <p className="text-[12.5px] text-ink-700">{stateSentence(d)}</p>

      {d.attempts.length > 0 && (
        <ol className="space-y-2">
          {d.attempts.map((a) => (
            <li key={a.id} className="rounded-xl border border-border bg-white px-3.5 py-2.5 text-[12.5px]">
              <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                <span
                  className={`size-1.5 rounded-full ${a.ok ? 'bg-approved' : 'bg-declined'}`}
                  aria-hidden
                />
                <span className="font-medium text-ink-900">Attempt {a.attempt}</span>
                <span className="text-ink-600">{attemptSummary(a)}</span>
                <time dateTime={a.at} className="ml-auto text-ink-500">
                  {formatMoment(a.at)}
                </time>
              </div>
              {a.response && (
                <pre className="mt-1.5 max-h-24 overflow-auto font-mono text-[11.5px] break-all whitespace-pre-wrap text-ink-600">
                  {a.response}
                </pre>
              )}
            </li>
          ))}
        </ol>
      )}

      <div>
        <div className="mb-1.5 flex items-center justify-between gap-3">
          <p className="text-[12px] font-medium text-ink-700">What was sent</p>
          <CopyButton
            text={body}
            testId={`delivery-copy-${d.id}`}
            className="border border-border bg-white px-2.5 py-1 text-[12px] text-ink-700 hover:bg-ink-50"
          />
        </div>
        <pre className="max-h-64 overflow-auto rounded-xl border border-border bg-white p-3.5 font-mono text-[11.5px] leading-relaxed text-ink-800">
          {body}
        </pre>
      </div>

      {canResend && (
        <div className="flex flex-wrap items-center gap-3">
          <button
            type="button"
            onClick={() => void resend()}
            disabled={sending}
            aria-busy={sending}
            data-testid={`delivery-resend-${d.id}`}
            className={BTN_SECONDARY}
          >
            {sending ? (
              <Loader2 size={13} className="animate-spin" aria-hidden />
            ) : (
              <RotateCcw size={13} aria-hidden />
            )}
            {sending ? 'Sending…' : 'Send again'}
          </button>
          <span className={`${HINT} min-w-0 flex-1 basis-56`} role="status">
            {sentAgain
              ? 'Queued to send again. It appears at the top of the list once it is tried.'
              : 'With the same event id, so a receiver that has it drops the repeat.'}
          </span>
          {error && (
            <div className="w-full">
              <InlineError testId={`delivery-error-${d.id}`}>{error}</InlineError>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
