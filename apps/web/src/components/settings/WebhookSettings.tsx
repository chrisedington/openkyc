import type { WebhookDeliveryView, WebhookEndpointView, WebhookSettingsView } from '@openkyc/core/browser';
import { Loader2, Lock, Plus, Webhook } from 'lucide-react';
import { useCallback, useEffect, useId, useState, type FormEvent } from 'react';
import { apiFetch } from '../../lib/api.ts';
import { usePolling } from '../../lib/use-live-refresh.ts';
import { EmptyState, LoadError, SkeletonList } from '../States.tsx';
import { attempt } from './failures.ts';
import { SecretCallout, type ShownSecret } from './SecretCallout.tsx';
import { BTN_PRIMARY, HINT, InlineError, INPUT, LABEL, SettingsCard, StaleList } from './ui.tsx';
import { WebhookDeliveryLog } from './WebhookDeliveryLog.tsx';
import { WebhookEndpointRow } from './WebhookEndpointRow.tsx';

const REFRESH_MS = 10_000;

interface Props {
  meRole: string;
  stepUpOk: boolean;
  onStepUpNeeded: () => void;
  /** The signing secret of an endpoint just added, held by the page until it is dismissed. */
  secret: ShownSecret | null;
  onSecret: (secret: ShownSecret) => void;
  onDismissSecret: () => void;
}

/**
 * Where OpenKYC tells the business's own systems that a case changed, and the log of what it sent.
 * Adding and removing an endpoint needs step-up; sending a test or a delivery again does not.
 */
export function WebhookSettings(props: Props) {
  const isAdmin = props.meRole === 'owner' || props.meRole === 'admin';
  const [version, setVersion] = useState(0);
  const [loaded, setLoaded] = useState<{ version: number; data: WebhookSettingsView } | null>(null);
  const [failed, setFailed] = useState(false);
  // Stable, so a row polling for its test result keeps one timer rather than one per render.
  const refresh = useCallback(() => setVersion((v) => v + 1), []);

  useEffect(() => {
    if (!isAdmin) return;
    let active = true;
    apiFetch<WebhookSettingsView>('/api/v1/webhooks').then(
      (data) => {
        if (!active) return;
        setLoaded({ version, data });
        setFailed(false);
      },
      () => {
        if (active) setFailed(true);
      },
    );
    return () => {
      active = false;
    };
  }, [isAdmin, version]);

  // Deliveries arrive from the worker on their own; keep the log current while it is on screen.
  usePolling(refresh, isAdmin ? REFRESH_MS : undefined, true);

  if (!isAdmin) {
    return (
      <div className="surface-card">
        <EmptyState icon={Lock} title="Only owners and admins manage webhooks" testId="webhooks-admin-only">
          An endpoint hears about every case in the workspace, so adding and removing one is kept to them.
        </EmptyState>
      </div>
    );
  }
  if (!loaded) {
    return (
      <div className="surface-card">
        {failed ? (
          <LoadError what="The webhooks" onRetry={refresh} testId="webhooks-load-error" />
        ) : (
          <div data-testid="webhooks-loading">
            <p className="sr-only" role="status">
              Loading the webhooks…
            </p>
            <SkeletonList rows={3} />
          </div>
        )}
      </div>
    );
  }

  const { webhooks, deliveries } = loaded.data;
  return (
    <div className="space-y-5" data-testid="webhook-settings">
      <Endpoints {...props} endpoints={webhooks} deliveries={deliveries} stale={failed} onChanged={refresh} />
      <WebhookDeliveryLog
        deliveries={deliveries}
        endpoints={webhooks}
        refreshing={loaded.version !== version && !failed}
        onRefresh={refresh}
      />
    </div>
  );
}

function Endpoints(
  props: Props & {
    endpoints: WebhookEndpointView[];
    deliveries: WebhookDeliveryView[];
    stale: boolean;
    onChanged: () => void;
  },
) {
  const [url, setUrl] = useState('');
  const [adding, setAdding] = useState(false);
  const [error, setError] = useState('');
  const urlId = useId();

  const add = async (event: FormEvent) => {
    event.preventDefault();
    setError('');
    if (!props.stepUpOk) {
      props.onStepUpNeeded();
      return;
    }
    setAdding(true);
    try {
      const owner = url.trim();
      const { signingSecret } = await attempt(
        () =>
          apiFetch<{ signingSecret: string }>('/api/v1/webhooks', {
            method: 'POST',
            body: JSON.stringify({ url: owner, events: ['case.status_changed'] }),
          }),
        'The endpoint was not added. Give its full address, starting with https://.',
        props.onStepUpNeeded,
      );
      props.onSecret({ owner, secret: signingSecret });
      setUrl('');
      props.onChanged();
    } catch (e) {
      setError(e instanceof Error ? e.message : '');
    } finally {
      setAdding(false);
    }
  };

  return (
    <SettingsCard
      icon={Webhook}
      title="Endpoints"
      description="OpenKYC posts to these each time a case changes status, signed with the endpoint’s secret, so your system can act on a decision without asking for it. Check the signature before you trust a delivery."
      testId="webhook-endpoints"
    >
      <div className="space-y-3 px-5 pb-5">
        <form onSubmit={(event) => void add(event)}>
          <label htmlFor={urlId} className={LABEL}>
            Address of a new endpoint
          </label>
          <div className="mt-1.5 flex flex-wrap gap-2">
            <input
              id={urlId}
              type="url"
              inputMode="url"
              required
              value={url}
              onChange={(e) => setUrl(e.target.value)}
              placeholder="https://api.example.com/webhooks/openkyc"
              autoComplete="off"
              spellCheck={false}
              aria-describedby={`${urlId}-hint`}
              data-testid="new-webhook-url"
              className={`${INPUT} min-w-0 flex-1 basis-64 font-mono`}
            />
            <button
              type="submit"
              disabled={adding || !url.trim()}
              aria-busy={adding}
              data-testid="create-webhook-button"
              className={`${BTN_PRIMARY} flex-1 sm:flex-none`}
            >
              {adding ? (
                <Loader2 size={14} className="animate-spin" aria-hidden />
              ) : (
                <Plus size={14} aria-hidden />
              )}
              {adding ? 'Adding…' : 'Add endpoint'}
            </button>
          </div>
          <p id={`${urlId}-hint`} className={`${HINT} body-pretty mt-1.5 max-w-[88ch]`}>
            A public https:// address on your own server. Private and internal addresses are refused.
            {!props.stepUpOk &&
              ' Adding or removing an endpoint needs you to confirm it is you first, at the top of this page.'}
          </p>
        </form>
        {error && <InlineError testId="webhook-error">{error}</InlineError>}
        {props.secret && (
          <SecretCallout
            title="Signing secret for your new endpoint"
            shown={props.secret}
            testId="created-webhook-secret"
            copyTestId="copy-webhook-secret"
            dismissTestId="dismiss-webhook-secret"
            onDismiss={props.onDismissSecret}
          >
            Put it where your server keeps its secrets, and use it to check the signature on each delivery.
            Then send a test event below to see that it verifies.
          </SecretCallout>
        )}
      </div>

      <div className="border-t border-border">
        {props.endpoints.length === 0 ? (
          <EmptyState icon={Webhook} title="No endpoints yet" testId="webhooks-empty">
            Without one, your system learns a case’s outcome only by asking. Add the address of the server
            that should hear when a case is approved, declined or needs the applicant again.
          </EmptyState>
        ) : (
          <ul className="divide-y divide-border">
            {props.endpoints.map((endpoint) => (
              <WebhookEndpointRow
                key={endpoint.id}
                endpoint={endpoint}
                deliveries={props.deliveries}
                stepUpOk={props.stepUpOk}
                onStepUpNeeded={props.onStepUpNeeded}
                onChanged={props.onChanged}
              />
            ))}
          </ul>
        )}
        {props.stale && <StaleList onRetry={props.onChanged} testId="webhooks-refresh" />}
      </div>
    </SettingsCard>
  );
}
