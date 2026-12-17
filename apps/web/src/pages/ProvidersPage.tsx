import { AlertCircle, Info } from 'lucide-react';
import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { Link, useLocation } from 'react-router';
import { isAdminRole, screensWithOpenSanctions, type CatalogEntry } from '@openkyc/core/browser';
import type { MePayload } from '../components/AppShell.tsx';
import { ModelPlanNote, type PolicyForPlan } from '../components/providers/ModelPlanNote.tsx';
import { ProviderRow } from '../components/providers/ProviderRow.tsx';
import { RecordChecks } from '../components/providers/RecordChecks.tsx';
import { ReadinessSummary } from '../components/setup/ReadinessSummary.tsx';
import type { ProviderSave, ProvidersResponse } from '../components/providers/types.ts';
import { StatusChip } from '../components/StatusChip.tsx';
import { apiFetch } from '../lib/api.ts';
import { useWindowFocus } from '../lib/use-window-focus.ts';

type Load = { status: 'loading' } | { status: 'error' } | { status: 'ready'; data: ProvidersResponse };

const SECTIONS: Array<{ title: string; intro: string; families: string[] }> = [
  {
    title: 'Company registers',
    intro: 'Business cases look the company up in each register that is on.',
    families: ['registry'],
  },
  {
    title: 'Screening',
    intro: 'Every name in a case is checked against one of these.',
    families: ['screening'],
  },
  {
    title: 'News',
    intro: 'Reports about each person and business, judged for whether they are about them.',
    families: ['media'],
  },
  {
    title: 'Record checks',
    intro:
      "A person's details against government registers, credit bureaus and address and phone records in their country. Runs only in flows that include the records check.",
    families: ['identity_records'],
  },
  { title: 'Models', intro: '', families: ['decision_model', 'model'] },
];

function Section(props: { title: string; intro?: string; clip?: boolean; children: ReactNode }) {
  return (
    <section className="space-y-2">
      <div>
        <h2 className="font-mono text-[10.5px] text-ink-500 uppercase">{props.title}</h2>
        {props.intro && <p className="mt-0.5 text-[12.5px] text-ink-500">{props.intro}</p>}
      </div>
      {/* The model lists open over the card's edge, so the Models card does not clip. */}
      <div className={`surface-card divide-y divide-border ${props.clip === false ? '' : 'overflow-hidden'}`}>
        {props.children}
      </div>
    </section>
  );
}

function Skeleton() {
  return (
    <div aria-hidden className="surface-card divide-y divide-border overflow-hidden">
      {['a', 'b', 'c'].map((k) => (
        <div key={k} className="flex items-start justify-between gap-4 px-5 py-4">
          <div className="space-y-1.5">
            <div className="h-3 w-40 animate-pulse rounded bg-ink-100" />
            <div className="h-2.5 w-72 animate-pulse rounded bg-ink-100/70" />
          </div>
          <div className="h-6 w-10 animate-pulse rounded-full bg-ink-100" />
        </div>
      ))}
    </div>
  );
}

const readProviders = () => apiFetch<ProvidersResponse>('/api/v1/providers');

export function ProvidersPage({ me }: { me: MePayload }) {
  const [load, setLoad] = useState<Load>({ status: 'loading' });
  const canManage = isAdminRole(me.user.role);

  const refresh = useCallback(
    () =>
      readProviders().then(
        (data) => setLoad({ status: 'ready', data }),
        () => setLoad({ status: 'error' }),
      ),
    [],
  );
  // Another admin, or this one in another tab, may change the providers while this page is open.
  // Read them again on coming back; a read that fails then keeps what is shown, and edits not yet
  // saved stay in their rows.
  useWindowFocus(
    useCallback(() => {
      readProviders().then(
        (data) => setLoad({ status: 'ready', data }),
        () => undefined,
      );
    }, []),
  );
  // Policies, to warn where a change of models leaves one short of the judges it asks for. Without
  // them the page still works; it only cannot warn.
  const [policies, setPolicies] = useState<PolicyForPlan[]>([]);
  useEffect(() => {
    void refresh();
    apiFetch<{ policies: PolicyForPlan[] }>('/api/v1/policies').then(
      (res) => setPolicies(res.policies),
      () => setPolicies([]),
    );
  }, [refresh]);

  const save = async (body: ProviderSave) => {
    await apiFetch('/api/v1/providers', { method: 'PUT', body: JSON.stringify(body) });
    await refresh();
  };

  // A link to one provider, such as from the setup checklist, lands on its row once the page has loaded.
  const { hash } = useLocation();
  const loaded = load.status === 'ready';
  useEffect(() => {
    if (loaded && hash.startsWith('#provider-')) document.getElementById(hash.slice(1))?.scrollIntoView();
  }, [loaded, hash]);

  return (
    <div className="max-w-4xl space-y-6 p-4 sm:p-6" data-testid="providers-page">
      <div>
        <h1 className="text-[20px] font-semibold tracking-tight text-ink-950">Providers</h1>
        <p className="mt-0.5 text-[13px] text-ink-500">
          Where checks get their data, and which models judge cases and write reviewer summaries. Keys are
          encrypted before they are stored.
        </p>
      </div>

      {!canManage && (
        <p
          className="flex items-start gap-2 rounded-xl bg-brand/5 px-4 py-2.5 text-[12.5px] text-ink-700"
          data-testid="providers-read-only"
        >
          <Info size={14} className="mt-0.5 shrink-0 text-brand" aria-hidden />
          Only an admin of this workspace can change providers.
        </p>
      )}

      {load.status === 'loading' && <Skeleton />}
      {load.status === 'error' && (
        <div className="surface-card p-10 text-center" data-testid="providers-load-error">
          <AlertCircle size={20} className="mx-auto text-declined" aria-hidden />
          <p className="mt-2 font-medium text-ink-900">The providers did not load</p>
          <button
            type="button"
            onClick={() => {
              setLoad({ status: 'loading' });
              void refresh();
            }}
            data-testid="providers-retry"
            className="btn-press mt-3 rounded-xl border border-border px-4 py-2 text-[13px] font-medium text-ink-800 hover:bg-ink-50"
          >
            Try again
          </button>
        </div>
      )}
      {load.status === 'ready' && (
        <>
          <ReadinessSummary checks={load.data.readiness} canManage={canManage} />
          <Sections
            data={load.data}
            policies={policies}
            canManage={canManage}
            cloud={me.deploymentMode === 'cloud'}
            onSave={save}
          />
        </>
      )}
    </div>
  );
}

function Sections(props: {
  data: ProvidersResponse;
  policies: readonly PolicyForPlan[];
  canManage: boolean;
  /** A cloud service: Ollama is its operator's server, so there is nothing for a workspace to download. */
  cloud: boolean;
  onSave: (body: ProviderSave) => Promise<void>;
}) {
  const { catalog, configured, models, sanctionsIndexCount } = props.data;
  const savedOf = (item: CatalogEntry) =>
    configured.find((c) => c.family === item.family && c.provider === item.provider);
  const openSanctionsOn = screensWithOpenSanctions(configured);
  const showLink = (item: CatalogEntry) => props.canManage && !(props.cloud && item.provider === 'ollama');

  return (
    <>
      {SECTIONS.map((section) => {
        const items = catalog.filter((c) => section.families.includes(c.family));
        if (items.length === 0) return null;
        return (
          <Section
            key={section.title}
            title={section.title}
            intro={section.intro}
            clip={section.title !== 'Models'}
          >
            {section.title === 'Models' && <ModelPlanNote plan={models} policies={props.policies} />}
            {items.map((item) =>
              item.provider === 'local-sanctions' ? (
                // The workspace's own lists screen whenever OpenSanctions is off; there is nothing to turn on.
                <ProviderRow
                  key={item.provider}
                  item={item}
                  canManage={props.canManage}
                  onSave={props.onSave}
                  status={
                    openSanctionsOn ? (
                      <StatusChip size="xs" testId="providers-lists-status">
                        Not in use
                      </StatusChip>
                    ) : sanctionsIndexCount === 0 ? (
                      // In use, but with nothing in it nothing is screened.
                      <StatusChip tone="review" size="xs" testId="providers-lists-status">
                        Empty
                      </StatusChip>
                    ) : (
                      <StatusChip tone="approved" size="xs" testId="providers-lists-status">
                        In use
                      </StatusChip>
                    )
                  }
                  control={
                    <Link
                      to="/lists"
                      data-testid="providers-lists-link"
                      className="btn-press shrink-0 self-start rounded-lg border border-border px-3 py-1.5 text-[12px] font-medium text-ink-800 transition-colors hover:bg-ink-50"
                    >
                      {props.canManage ? 'Manage lists' : 'See lists'} ·{' '}
                      {sanctionsIndexCount.toLocaleString()} {sanctionsIndexCount === 1 ? 'entry' : 'entries'}
                    </Link>
                  }
                />
              ) : (
                <ProviderRow
                  key={item.provider}
                  item={item}
                  saved={savedOf(item)}
                  canManage={props.canManage}
                  showLink={showLink(item)}
                  onSave={props.onSave}
                >
                  {item.family === 'identity_records' && (
                    <RecordChecks
                      family={item.family}
                      provider={item.provider}
                      saved={savedOf(item)}
                      canManage={props.canManage}
                      onSave={props.onSave}
                    />
                  )}
                </ProviderRow>
              ),
            )}
          </Section>
        );
      })}
    </>
  );
}
