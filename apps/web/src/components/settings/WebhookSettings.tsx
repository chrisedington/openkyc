import type { WebhookDeliveryView, WebhookEndpointView, WebhookSettingsView } from '@openkyc/core/browser';
import { Check, Copy, Loader2, Send, Trash2, Webhook } from 'lucide-react';
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { ApiError, apiFetch } from '../../lib/api.ts';
import { timeAgo } from '../../lib/time.ts';
import { WebhookDeliveryLog, attemptSummary, stateLabel } from './WebhookDeliveryLog.tsx';

/** How long a test waits for the worker before saying it has not been sent. */
const TEST_WAIT_MS = 20_000;
const REFRESH_MS = 10_000;

/**
 * Where OpenKYC tells the business's own systems that a case changed, and the log of what it sent.
 * Adding and removing an endpoint needs step-up; sending a test or a delivery again does not.
 */
export function WebhookSettings(props: { meRole: string; stepUpOk: boolean; onStepUpNeeded: () => void }) {
  const isAdmin = props.meRole === 'owner' || props.meRole === 'admin';
  const [version, setVersion] = useState(0);
  const [loaded, setLoaded] = useState<{ version: number; data: WebhookSettingsView } | null>(null);
  const [loadError, setLoadError] = useState('');
  // Stable, so a row polling for its test result keeps one timer rather than one per render.
  const refresh = useCallback(() => setVersion((v) => v + 1), []);

  useEffect(() => {
    if (!isAdmin) return;
    let active = true;
    apiFetch<WebhookSettingsView>('/api/v1/webhooks').then(
      (data) => {
        if (active) setLoaded({ version, data });
      },
      (e: unknown) => {
        if (active) setLoadError(e instanceof ApiError ? e.message : 'Could not load webhooks.');
      },
    );
    return () => {
      active = false;
    };
  }, [isAdmin, version]);

  // Deliveries arrive from the worker on their own; keep the log current while it is on screen.
  useEffect(() => {
    if (!isAdmin) return;
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') setVersion((v) => v + 1);
    }, REFRESH_MS);
    return () => window.clearInterval(timer);
  }, [isAdmin]);

  if (!isAdmin) {
    return (
      <p className="surface-card p-5 text-[13px] text-ink-600" data-testid="webhooks-admin-only">
        Only owners and admins manage webhooks: an endpoint hears about every case in the workspace.
      </p>
    );
  }
  if (!loaded) {
    return loadError ? (
      <p className="surface-card p-5 text-[13px] text-declined" data-testid="webhooks-load-error">
        {loadError}
      </p>
    ) : (
      <div
        className="surface-card flex items-center gap-2 p-5 text-[13px] text-ink-500"
        data-testid="webhooks-loading"
      >
        <Loader2 size={15} className="animate-spin" /> Loading webhooks…
      </div>
    );
  }

  const { webhooks, deliveries } = loaded.data;
  return (
    <div className="space-y-5" data-testid="webhook-settings">
      <Endpoints
        endpoints={webhooks}
        deliveries={deliveries}
        stepUpOk={props.stepUpOk}
        onStepUpNeeded={props.onStepUpNeeded}
        onChanged={refresh}
      />
      <WebhookDeliveryLog
        deliveries={deliveries}
        endpoints={webhooks}
        refreshing={loaded.version !== version}
        onRefresh={refresh}
      />
    </div>
  );
}

function Endpoints(props: {
  endpoints: WebhookEndpointView[];
  deliveries: WebhookDeliveryView[];
  stepUpOk: boolean;
  onStepUpNeeded: () => void;
  onChanged: () => void;
}) {
  const [url, setUrl] = useState('');
  const [adding, setAdding] = useState(false);
  const [error, setError] = useState('');
  const [secret, setSecret] = useState('');
  const [copied, setCopied] = useState(false);

  const add = async (e: FormEvent) => {
    e.preventDefault();
    if (!props.stepUpOk) {
      props.onStepUpNeeded();
      return;
    }
    setAdding(true);
    setError('');
    setSecret('');
    try {
      const res = await apiFetch<{ signingSecret: string }>('/api/v1/webhooks', {
        method: 'POST',
        body: JSON.stringify({ url: url.trim(), events: ['case.status_changed'] }),
      });
      setSecret(res.signingSecret);
      setUrl('');
      props.onChanged();
    } catch (err) {
      if (err instanceof ApiError && err.code === 'step_up_required') props.onStepUpNeeded();
      setError(err instanceof ApiError ? err.message : 'The endpoint was not added. Try again.');
    } finally {
      setAdding(false);
    }
  };

  const copySecret = async () => {
    await navigator.clipboard.writeText(secret);
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };

  return (
    <section className="surface-card divide-y divide-border" data-testid="webhook-endpoints">
      <div className="p-5">
        <h2 className="font-semibold text-ink-950">Endpoints</h2>
        <p className="body-pretty mt-0.5 max-w-[72ch] text-[12.5px] text-ink-500">
          OpenKYC posts to these each time a case changes status, signed with the endpoint’s secret, so your
          system can act on a decision without polling. Verify the signature before you trust a delivery.
        </p>
        <form onSubmit={add} className="mt-4 flex flex-wrap gap-2">
          <label htmlFor="new-webhook-url" className="sr-only">
            Endpoint URL
          </label>
          <input
            id="new-webhook-url"
            type="url"
            required
            value={url}
            onChange={(e) => setUrl(e.target.value)}
            placeholder="https://api.example.com/webhooks/openkyc"
            data-testid="new-webhook-url"
            className="h-10 min-w-0 flex-1 basis-64 rounded-xl border border-border bg-white px-3 font-mono text-[12.5px] outline-none focus:border-ink-400"
          />
          <button
            type="submit"
            disabled={adding || !url.trim()}
            data-testid="create-webhook-button"
            className="btn-press inline-flex h-10 items-center gap-1.5 rounded-xl bg-ink-950 px-4 text-[13px] font-medium text-white hover:bg-ink-800 disabled:opacity-40"
          >
            {adding ? <Loader2 size={14} className="animate-spin" /> : <Webhook size={14} />} Add endpoint
          </button>
        </form>
        {!props.stepUpOk && (
          <p className="mt-2 text-[12px] text-ink-500">
            Adding or removing an endpoint needs you to confirm it is you first, at the top of this page.
          </p>
        )}
        {error && (
          <p role="alert" className="mt-2 text-[12.5px] text-declined" data-testid="webhook-error">
            {error}
          </p>
        )}
        {secret && (
          <div
            className="fade-in mt-4 rounded-xl border border-brand/30 bg-brand-soft p-3.5"
            data-testid="created-webhook-secret"
          >
            <div className="flex items-center justify-between gap-3">
              <p className="text-[12.5px] font-medium text-brand-strong">Signing secret: shown once</p>
              <button
                type="button"
                onClick={copySecret}
                data-testid="copy-webhook-secret"
                className="inline-flex items-center gap-1 text-[12px] font-medium text-brand-strong hover:underline"
              >
                {copied ? <Check size={12} /> : <Copy size={12} />} {copied ? 'Copied' : 'Copy'}
              </button>
            </div>
            <code className="mt-1 block font-mono text-[12.5px] break-all text-ink-950">{secret}</code>
            <p className="mt-1.5 text-[12px] text-ink-600">
              Store it where your server keeps its secrets. Send a test event below to check it verifies.
            </p>
          </div>
        )}
      </div>

      {props.endpoints.length === 0 ? (
        <div className="px-5 py-8 text-center" data-testid="webhooks-empty">
          <p className="text-[13.5px] font-medium text-ink-900">No endpoints yet</p>
          <p className="body-pretty mx-auto mt-1 max-w-[50ch] text-[12.5px] text-ink-500">
            Without one, your system learns a case’s outcome only by asking. Add the URL of the server that
            should hear when a case is approved, declined or needs the applicant again.
          </p>
        </div>
      ) : (
        props.endpoints.map((endpoint) => (
          <EndpointRow
            key={endpoint.id}
            endpoint={endpoint}
            deliveries={props.deliveries}
            stepUpOk={props.stepUpOk}
            onStepUpNeeded={props.onStepUpNeeded}
            onChanged={props.onChanged}
          />
        ))
      )}
    </section>
  );
}

function EndpointRow(props: {
  endpoint: WebhookEndpointView;
  deliveries: WebhookDeliveryView[];
  stepUpOk: boolean;
  onStepUpNeeded: () => void;
  onChanged: () => void;
}) {
  const { endpoint } = props;
  const [test, setTest] = useState<{ jobId: string; timedOut: boolean } | null>(null);
  const [busy, setBusy] = useState<'test' | 'remove' | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [error, setError] = useState('');
  const mine = props.deliveries.filter((d) => d.webhookId === endpoint.id);
  const last = mine.find((d) => d.state !== 'waiting');
  const testResult = test ? props.deliveries.find((d) => d.id === test.jobId) : undefined;
  const testDone = testResult !== undefined && testResult.state !== 'waiting';
  const { onChanged } = props;

  // While a test waits for the worker, look again every second; stop after a while and say why.
  useEffect(() => {
    if (!test || testDone || test.timedOut) return;
    const poll = window.setInterval(onChanged, 1000);
    const stop = window.setTimeout(() => setTest({ ...test, timedOut: true }), TEST_WAIT_MS);
    return () => {
      window.clearInterval(poll);
      window.clearTimeout(stop);
    };
  }, [test, testDone, onChanged]);

  const sendTest = async () => {
    setBusy('test');
    setError('');
    try {
      const { id } = await apiFetch<{ id: string }>(`/api/v1/webhooks/${endpoint.id}/test`, {
        method: 'POST',
      });
      setTest({ jobId: id, timedOut: false });
      onChanged();
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'The test was not sent. Try again.');
    } finally {
      setBusy(null);
    }
  };

  const remove = async () => {
    if (!props.stepUpOk) {
      props.onStepUpNeeded();
      return;
    }
    setBusy('remove');
    setError('');
    try {
      await apiFetch(`/api/v1/webhooks/${endpoint.id}`, { method: 'DELETE' });
      onChanged();
    } catch (e) {
      if (e instanceof ApiError && e.code === 'step_up_required') props.onStepUpNeeded();
      setError(e instanceof ApiError ? e.message : 'It was not removed. Try again.');
      setBusy(null);
    }
  };

  return (
    <div className="space-y-2.5 p-5" data-testid={`webhook-row-${endpoint.id}`}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="font-mono text-[12.5px] break-all text-ink-950">{endpoint.url}</p>
          <p className="mt-1 flex flex-wrap items-center gap-x-2 text-[12px] text-ink-500">
            <span className="rounded-md bg-surface-2 px-1.5 py-0.5 font-mono text-[11px] text-ink-700">
              {endpoint.events.join(', ')}
            </span>
            {last ? (
              <span
                className="inline-flex items-center gap-1.5"
                data-testid={`webhook-health-${endpoint.id}`}
              >
                <span
                  className={`size-1.5 rounded-full ${last.state === 'delivered' ? 'bg-approved' : last.state === 'retrying' ? 'bg-review' : 'bg-declined'}`}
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
        {!confirming ? (
          <div className="flex shrink-0 items-center gap-1.5">
            <button
              type="button"
              onClick={sendTest}
              disabled={busy !== null || (test !== null && !testDone && !test.timedOut)}
              data-testid={`webhook-test-${endpoint.id}`}
              className="btn-press inline-flex h-9 items-center gap-1.5 rounded-xl border border-border px-3 text-[12.5px] font-medium text-ink-900 hover:bg-ink-50 disabled:opacity-50"
            >
              {busy === 'test' || (test && !testDone && !test.timedOut) ? (
                <Loader2 size={13} className="animate-spin" />
              ) : (
                <Send size={13} />
              )}
              Send test event
            </button>
            <button
              type="button"
              onClick={() => setConfirming(true)}
              aria-label={`Remove ${endpoint.url}`}
              data-testid={`webhook-remove-${endpoint.id}`}
              className="btn-press flex size-9 items-center justify-center rounded-xl text-ink-500 hover:bg-declined-soft hover:text-declined"
            >
              <Trash2 size={14} />
            </button>
          </div>
        ) : (
          <div
            className="fade-in flex shrink-0 flex-wrap items-center gap-2"
            data-testid={`webhook-remove-confirm-${endpoint.id}`}
          >
            <span className="text-[12.5px] text-ink-700">Stop sending events here?</span>
            <button
              type="button"
              onClick={remove}
              disabled={busy === 'remove'}
              data-testid={`webhook-remove-yes-${endpoint.id}`}
              className="btn-press inline-flex h-8 items-center gap-1 rounded-lg bg-declined px-3 text-[12.5px] font-medium text-white disabled:opacity-50"
            >
              {busy === 'remove' && <Loader2 size={12} className="animate-spin" />} Remove
            </button>
            <button
              type="button"
              onClick={() => setConfirming(false)}
              data-testid={`webhook-remove-cancel-${endpoint.id}`}
              className="h-8 rounded-lg px-2.5 text-[12.5px] font-medium text-ink-600 hover:bg-ink-50"
            >
              Keep it
            </button>
          </div>
        )}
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
      {error && (
        <p role="alert" className="text-[12.5px] text-declined">
          {error}
        </p>
      )}
    </div>
  );
}
