import {
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  CircleDashed,
  Info,
  Loader2,
  RotateCw,
} from 'lucide-react';
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { Link, useLocation } from 'react-router';
import {
  isAdminRole,
  keyNeededToTurnOn,
  screensWithOpenSanctions,
  type CatalogEntry,
} from '@openkyc/core/browser';
import type { MePayload } from '../components/AppShell.tsx';
import { LeaveGuard } from '../components/LeaveGuard.tsx';
import { ModelPlanNote, type PolicyForPlan } from '../components/providers/ModelPlanNote.tsx';
import { ProviderRow } from '../components/providers/ProviderRow.tsx';
import { ReadinessSummary } from '../components/setup/ReadinessSummary.tsx';
import {
  READ_ONLY_NOTE_ID,
  type ProviderSave,
  type ProvidersResponse,
  type SavedProvider,
} from '../components/providers/types.ts';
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
    <div aria-hidden className="space-y-6" data-testid="providers-loading">
      {['a', 'b'].map((section) => (
        <div key={section} className="space-y-2">
          <div className="h-2.5 w-32 animate-pulse rounded bg-ink-100" />
          <div className="surface-card divide-y divide-border overflow-hidden">
            {['a', 'b', 'c'].map((k) => (
              <div key={k} className="flex items-start justify-between gap-4 px-4 py-4 sm:px-5">
                <div className="min-w-0 flex-1 space-y-1.5">
                  <div className="h-3 w-40 max-w-full animate-pulse rounded bg-ink-100" />
                  <div className="h-2.5 w-72 max-w-full animate-pulse rounded bg-ink-100/70" />
                </div>
                <div className="h-6 w-10 shrink-0 animate-pulse rounded-full bg-ink-100" />
              </div>
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}

const readProviders = () => apiFetch<ProvidersResponse>('/api/v1/providers');

/**
 * The page's data with one provider as it was just saved, from what was sent. The read that follows
 * a save replaces it; if that read fails, the row still shows what the server now holds.
 */
function withSaved(data: ProvidersResponse, body: ProviderSave): ProvidersResponse {
  const same = (c: { family: string; provider: string }) =>
    c.family === body.family && c.provider === body.provider;
  const before = data.configured.find(same);
  const entry = data.catalog.find(same);
  const row: SavedProvider = {
    family: body.family,
    provider: body.provider,
    enabled: body.enabled,
    settings: body.settings,
    hasCredentials: Boolean(body.credentials) || (before?.hasCredentials ?? false),
    keyUnreadable: body.credentials ? false : before?.keyUnreadable,
    keyNeeded: entry ? keyNeededToTurnOn(entry, body.settings) : (before?.keyNeeded ?? false),
  };
  return {
    ...data,
    configured: before ? data.configured.map((c) => (same(c) ? row : c)) : [...data.configured, row],
  };
}

export function ProvidersPage({ me }: { me: MePayload }) {
  const [load, setLoad] = useState<Load>({ status: 'loading' });
  const canManage = isAdminRole(me.user.role);

  // Policies, to warn where a change of models leaves one short of the judges it asks for. Without
  // them the page still works; it only cannot warn.
  const [policies, setPolicies] = useState<PolicyForPlan[]>([]);
  // A change was saved and the page has not been read since: what it says of the plan may be old.
  const [behind, setBehind] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const savedSinceRead = useRef(false);
  // Each read takes the next number; only the newest may set state, so a read started on coming
  // back to the window cannot land over the one that followed a save.
  const latest = useRef(0);

  // A read that fails keeps what is shown, and edits not yet saved stay in their rows: the whole
  // page gives way to an error only when there is nothing to show.
  const refresh = useCallback(() => {
    const request = ++latest.current;
    apiFetch<{ policies: PolicyForPlan[] }>('/api/v1/policies').then(
      (res) => {
        if (request === latest.current) setPolicies(res.policies);
      },
      () => undefined,
    );
    return readProviders().then(
      (data) => {
        if (request !== latest.current) return;
        savedSinceRead.current = false;
        setBehind(false);
        setLoad({ status: 'ready', data });
      },
      () => {
        if (request !== latest.current) return;
        if (savedSinceRead.current) setBehind(true);
        setLoad((was) => (was.status === 'ready' ? was : { status: 'error' }));
      },
    );
  }, []);
  useEffect(() => {
    void refresh();
    return () => {
      latest.current += 1;
    };
  }, [refresh]);
  // Another admin, or this one in another tab, may change the providers or a policy while this page
  // is open, so both are read again on coming back.
  useWindowFocus(
    useCallback(() => {
      void refresh();
    }, [refresh]),
  );

  const save = useCallback(
    async (body: ProviderSave) => {
      await apiFetch('/api/v1/providers', { method: 'PUT', body: JSON.stringify(body) });
      savedSinceRead.current = true;
      setLoad((was) => (was.status === 'ready' ? { status: 'ready', data: withSaved(was.data, body) } : was));
      await refresh();
    },
    [refresh],
  );

  const refreshNow = async () => {
    setRefreshing(true);
    await refresh();
    setRefreshing(false);
  };

  // Rows holding edits that are not saved, by provider, so leaving the page asks first.
  const [unsaved, setUnsaved] = useState<Readonly<Record<string, string>>>({});
  const onDirty = useCallback((provider: string, name: string | null) => {
    setUnsaved((was) => {
      if ((was[provider] ?? null) === name) return was;
      const { [provider]: _gone, ...rest } = was;
      return name === null ? rest : { ...rest, [provider]: name };
    });
  }, []);

  // A link to one provider, such as from the setup checklist, lands on its row once the page has loaded.
  const { hash } = useLocation();
  const loaded = load.status === 'ready';
  useEffect(() => {
    if (loaded && hash.startsWith('#provider-')) document.getElementById(hash.slice(1))?.scrollIntoView();
  }, [loaded, hash]);

  return (
    <div className="max-w-4xl space-y-6 p-4 sm:p-6" data-testid="providers-page">
      <LeaveGuard unpublished={Object.values(unsaved)} title="Leave without saving?" lacking="saved" />
      <div>
        <h1 className="text-[20px] font-semibold tracking-tight text-ink-950">Providers</h1>
        <p className="mt-0.5 text-[13px] text-ink-500">
          Where checks get their data, and which models judge cases and write reviewer summaries. Keys are
          encrypted before they are stored.
        </p>
      </div>

      {!canManage && (
        <p
          id={READ_ONLY_NOTE_ID}
          className="flex items-start gap-2 rounded-xl bg-brand/5 px-4 py-2.5 text-[12.5px] text-ink-700"
          data-testid="providers-read-only"
        >
          <Info size={14} className="mt-0.5 shrink-0 text-brand" aria-hidden />
          Only an admin of this workspace can change providers.
        </p>
      )}

      {/* Kept in place whatever the state, so a screen reader hears the page loading again after a retry. */}
      <p role="status" className="sr-only">
        {load.status === 'loading' ? 'Loading providers…' : ''}
      </p>
      {load.status === 'loading' && <Skeleton />}
      {load.status === 'error' && (
        <div className="surface-card px-6 py-12 text-center" role="alert" data-testid="providers-load-error">
          <AlertCircle size={20} className="mx-auto text-declined" aria-hidden />
          <p className="mt-2 font-medium text-ink-900">The providers did not load</p>
          <p className="mt-1 text-[13px] text-ink-500">Check the connection and try again.</p>
          <button
            type="button"
            onClick={() => {
              setLoad({ status: 'loading' });
              void refresh();
            }}
            data-testid="providers-retry"
            className="btn-press mt-4 inline-flex items-center gap-1.5 rounded-xl border border-border bg-white px-4 py-2 text-[13px] font-medium text-ink-800 hover:bg-ink-50"
          >
            <RotateCw size={13} aria-hidden /> Try again
          </button>
        </div>
      )}
      {load.status === 'ready' && (
        <>
          {behind && (
            // It stays in view while the page scrolls: the save that it follows may be far down the page.
            <div
              role="alert"
              data-testid="providers-behind"
              className="surface-float fade-in sticky top-15 z-10 flex flex-wrap items-center justify-between gap-x-4 gap-y-2 border border-review/30 px-4 py-2.5 text-[12.5px] text-ink-800"
            >
              <span className="flex min-w-0 flex-1 basis-64 items-start gap-2">
                <AlertTriangle size={14} className="mt-0.5 shrink-0 text-review" aria-hidden />
                Your change was saved, but this page could not be read again, so what each check uses and who
                judges may be out of date.
              </span>
              <button
                type="button"
                onClick={() => void refreshNow()}
                disabled={refreshing}
                aria-busy={refreshing}
                data-testid="providers-behind-retry"
                className="btn-press inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-border bg-white px-3 py-1.5 text-[12.5px] font-medium text-ink-800 enabled:hover:bg-ink-50 disabled:opacity-60"
              >
                {refreshing ? (
                  <Loader2 size={13} className="animate-spin" aria-hidden />
                ) : (
                  <RotateCw size={13} aria-hidden />
                )}
                {refreshing ? 'Reading…' : 'Read it again'}
              </button>
            </div>
          )}
          <ReadinessSummary checks={load.data.readiness} canManage={canManage} />
          <Sections
            data={load.data}
            policies={policies}
            canManage={canManage}
            cloud={me.deploymentMode === 'cloud'}
            onSave={save}
            onDirty={onDirty}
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
  onDirty: (provider: string, name: string | null) => void;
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
                      <StatusChip
                        size="xs"
                        icon={<CircleDashed size={11} aria-hidden />}
                        testId="providers-lists-status"
                      >
                        Not in use
                      </StatusChip>
                    ) : sanctionsIndexCount === 0 ? (
                      // In use, but with nothing in it nothing is screened.
                      <StatusChip
                        tone="review"
                        size="xs"
                        icon={<AlertTriangle size={11} aria-hidden />}
                        testId="providers-lists-status"
                      >
                        Empty
                      </StatusChip>
                    ) : (
                      <StatusChip
                        tone="approved"
                        size="xs"
                        icon={<CheckCircle2 size={11} aria-hidden />}
                        testId="providers-lists-status"
                      >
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
                  onDirty={props.onDirty}
                />
              ),
            )}
          </Section>
        );
      })}
    </>
  );
}
