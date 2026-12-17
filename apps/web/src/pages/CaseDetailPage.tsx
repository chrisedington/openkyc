import { AlertCircle, ArrowLeft, ChevronDown } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { Link, useLocation, useParams } from 'react-router';
import { isAdminRole, isOpenScreeningStatus, REVIEWER_ROLES } from '@openkyc/core/browser';
import { hasPassword, type MePayload } from '../components/AppShell.tsx';
import { AgentTracePanel } from '../components/case/AgentTracePanel.tsx';
import { ActionButtons, CaseHeader, caseAbilities } from '../components/case/CaseHeader.tsx';
import { CompanySection } from '../components/case/CompanySection.tsx';
import { canConfirmSecondApproval } from '../components/case/SecondReviewerNote.tsx';
import type { ComposerMode } from '../components/case/DecisionComposer.tsx';
import { DeviceIpPanel } from '../components/case/DeviceIpPanel.tsx';
import { EvidenceLightboxProvider } from '../components/case/EvidenceLightbox.tsx';
import { EvidenceSection } from '../components/case/EvidenceSection.tsx';
import { IdentitySection, identityContent } from '../components/case/IdentitySection.tsx';
import { NotesSection } from '../components/case/NotesSection.tsx';
import { NotSetUpBanner } from '../components/case/NotSetUpBanner.tsx';
import { PropertiesSection, propertiesOf } from '../components/case/PropertiesSection.tsx';
import { ActivitySection, QuestionnaireSection } from '../components/case/RecordSections.tsx';
import { ScreeningSection } from '../components/case/ScreeningSection.tsx';
import { Section, SectionNav, type SectionLink } from '../components/case/Section.tsx';
import { SummarySection } from '../components/case/SummarySection.tsx';
import { isClosed, type CaseDetailPayload } from '../components/case/types.ts';
import { focusStepUp, StepUpBanner } from '../components/settings/StepUpBanner.tsx';
import { ApiError, apiFetch } from '../lib/api.ts';
import { modalDialogOpen } from '../lib/dialog.ts';
import { usePolling } from '../lib/use-live-refresh.ts';

type Load =
  | { state: 'loading' }
  | { state: 'failed'; message: string; notFound: boolean }
  | { state: 'ready'; data: CaseDetailPayload };

const LOADING: Load = { state: 'loading' };

const fetchCase = (id: string, signal?: AbortSignal): Promise<Load> =>
  apiFetch<CaseDetailPayload>(`/api/v1/cases/${id}`, { signal }).then(
    (data) => ({ state: 'ready', data }),
    (e: unknown) => ({
      state: 'failed',
      message: e instanceof ApiError ? e.message : 'The case could not be loaded.',
      notFound: e instanceof ApiError && e.status === 404,
    }),
  );

/** How often to look again while the case is changing without the reviewer. */
const POLL_MS: Partial<Record<string, number>> = { investigating: 3000, awaiting_applicant: 15000 };

const isTyping = (target: EventTarget | null) =>
  target instanceof HTMLElement &&
  (target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName));

function CaseSkeleton() {
  return (
    <div className="animate-pulse" data-testid="case-loading" aria-busy="true">
      <div className="border-b border-border bg-white px-6 py-6">
        <div className="mx-auto flex max-w-6xl items-center gap-4">
          <div className="size-10 rounded-xl bg-ink-100" />
          <div className="space-y-2">
            <div className="h-4 w-56 rounded bg-ink-100" />
            <div className="h-3 w-80 rounded bg-ink-100" />
          </div>
        </div>
      </div>
      <div className="mx-auto grid max-w-6xl gap-4 p-6 lg:grid-cols-[7fr_5fr]">
        <div className="h-56 rounded-xl bg-ink-100/70" />
        <div className="h-56 rounded-xl bg-ink-100/70" />
        <div className="h-64 rounded-xl bg-ink-100/70 lg:col-span-2" />
      </div>
    </div>
  );
}

export function CaseDetailPage({ me, onCrumbs }: { me: MePayload; onCrumbs?: (crumbs: string[]) => void }) {
  const { id = '' } = useParams();
  // What was loaded, and for which case. A result for another case is never shown at this one's
  // address, where its notes and actions would go to the case in the address.
  const [loaded, setLoaded] = useState<{ id: string; load: Load }>({ id, load: LOADING });
  const load = loaded.id === id ? loaded.load : LOADING;
  // The requests made for the case on screen, cancelled when the page moves to another case, so a
  // refresh held while the person chose a workspace is dropped rather than sent again.
  const requests = useRef<{ id: string; controller: AbortController } | null>(null);
  const [composing, setComposing] = useState<ComposerMode | null>(null);
  const [openEvidence, setOpenEvidence] = useState<string | null>(null);
  const [showTrace, setShowTrace] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [exportStepUpCaseId, setExportStepUpCaseId] = useState<string | null>(null);
  const exportNeedsStepUp = exportStepUpCaseId === id;
  const [notice, setNotice] = useState('');
  const [headerEl, setHeaderEl] = useState<HTMLDivElement | null>(null);
  const [headerInView, setHeaderInView] = useState(true);

  const reload = useCallback(async () => {
    const current = requests.current;
    // A refresh asked for by a case no longer on screen, such as by a note saved just before the
    // page moved on, is not sent.
    if (current?.id !== id) return;
    const { signal } = current.controller;
    const next = await fetchCase(id, signal);
    if (signal.aborted) return;
    // Keep showing the case if a refresh fails; the next action reports its own error.
    setLoaded((prev) => ({
      id,
      load: next.state === 'ready' || prev.id !== id || prev.load.state !== 'ready' ? next : prev.load,
    }));
  }, [id]);

  useEffect(() => {
    const opened = new AbortController();
    requests.current = { id, controller: opened };
    void fetchCase(id, opened.signal).then((next) => {
      if (!opened.signal.aborted) setLoaded({ id, load: next });
    });
    return () => opened.abort();
  }, [id]);

  const data = load.state === 'ready' ? load.data : null;
  const caseState = data?.case.state;

  // A link to one part of the case, such as #section-screening, lands there once the case has loaded.
  const { hash } = useLocation();
  const landedOn = useRef('');
  useEffect(() => {
    if (!data || !hash.startsWith('#section-') || landedOn.current === hash) return;
    landedOn.current = hash;
    requestAnimationFrame(() => document.getElementById(hash.slice(1))?.scrollIntoView({ block: 'start' }));
  }, [data, hash]);

  useEffect(() => {
    if (data) onCrumbs?.(['Cases', data.case.referenceCode]);
  }, [data, onCrumbs]);

  const poll = useCallback(() => void reload(), [reload]);
  usePolling(poll, caseState ? POLL_MS[caseState] : undefined);

  // Once the header's buttons scroll away, a smaller copy follows the reader.
  useEffect(() => {
    if (!headerEl) return;
    const observer = new IntersectionObserver(([entry]) => setHeaderInView(entry?.isIntersecting ?? true), {
      rootMargin: '-52px 0px 0px 0px',
    });
    observer.observe(headerEl);
    return () => observer.disconnect();
  }, [headerEl]);

  const canAct = (REVIEWER_ROLES as readonly string[]).includes(me.user.role);
  const canConfirm = canConfirmSecondApproval(me.user.role);
  const canManage = isAdminRole(me.user.role);
  const abilities = useMemo(
    () => (data ? caseAbilities(data, me.user.id, canAct, canConfirm, canManage) : null),
    [data, me.user.id, canAct, canConfirm, canManage],
  );

  const compose = useCallback((mode: ComposerMode | null) => {
    setComposing(mode);
    setNotice('');
    if (mode) window.scrollTo({ top: 0, behavior: 'smooth' });
  }, []);

  useEffect(() => {
    if (!abilities) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey || isTyping(e.target) || composing || modalDialogOpen()) return;
      const key = e.key.toLowerCase();
      if (
        abilities.decide &&
        (key === 'a' || key === 'd' || (key === 'r' && abilities.requestable.length > 0))
      ) {
        e.preventDefault();
        compose(key === 'a' ? 'approve' : key === 'd' ? 'decline' : 'request_info');
      } else if (key === 'n') {
        e.preventDefault();
        document.querySelector<HTMLTextAreaElement>('[data-testid="case-note-input"]')?.focus();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [abilities, composing, compose]);

  const cite = (evidenceId: string) => {
    setOpenEvidence(evidenceId);
    requestAnimationFrame(() =>
      document
        .getElementById(`evidence-${evidenceId}`)
        ?.scrollIntoView({ behavior: 'smooth', block: 'start' }),
    );
  };

  const exportCase = async () => {
    setExporting(true);
    try {
      // Recorded in the audit log, so it runs only when asked: never held and sent again later.
      const bundle = await apiFetch<Record<string, unknown>>(`/api/v1/cases/${id}/export`, { action: true });
      setExportStepUpCaseId(null);
      const url = URL.createObjectURL(
        new Blob([JSON.stringify(bundle, null, 2)], { type: 'application/json' }),
      );
      const a = document.createElement('a');
      a.href = url;
      a.download = `${data?.case.referenceCode ?? id}-export.json`;
      a.click();
      URL.revokeObjectURL(url);
    } catch (e) {
      if (e instanceof ApiError && e.code === 'step_up_required') {
        flushSync(() => setExportStepUpCaseId(id));
        focusStepUp();
      }
      setNotice(e instanceof ApiError ? e.message : 'The export failed. Try again.');
    } finally {
      setExporting(false);
    }
  };

  if (load.state === 'loading') return <CaseSkeleton />;
  if (load.state === 'failed') {
    return (
      <div className="mx-auto max-w-md px-6 py-20 text-center" data-testid="case-load-error">
        <AlertCircle size={24} className="mx-auto text-ink-500" />
        <p className="mt-3 font-medium text-ink-900">
          {load.notFound ? 'This case does not exist in this workspace.' : load.message}
        </p>
        <div className="mt-4 flex justify-center gap-2">
          {!load.notFound && (
            <button
              type="button"
              onClick={() => {
                setLoaded({ id, load: LOADING });
                void reload();
              }}
              data-testid="case-retry"
              className="btn-press rounded-lg bg-ink-950 px-3.5 py-1.5 text-[13px] font-medium text-white"
            >
              Try again
            </button>
          )}
          <Link
            to="/cases"
            className="btn-press flex items-center gap-1.5 rounded-lg border border-border px-3.5 py-1.5 text-[13px] font-medium text-ink-700"
          >
            <ArrowLeft size={14} /> Back to cases
          </Link>
        </div>
      </div>
    );
  }

  const d = load.data;
  const business = d.case.subjectType === 'business';
  // A business case shows identity documents only when a director's or the business's were sent.
  const showIdentity = !business || !identityContent(d).empty;
  const closed = isClosed(d.case.state);
  const hasStep = (kind: string) => d.case.workflowSnapshot.steps.some((s) => s.kind === kind);
  const openMatches = d.screeningMatches.filter((m) => isOpenScreeningStatus(m.status)).length;
  const investigating = d.case.state === 'investigating';
  const ab = abilities ?? caseAbilities(d, me.user.id, canAct, canConfirm, canManage);

  const links: SectionLink[] = [
    { id: 'summary', label: 'Summary' },
    { id: 'properties', label: 'Properties', badge: propertiesOf(d).length },
    ...(business ? [{ id: 'company', label: 'Company' }] : []),
    ...(showIdentity ? [{ id: 'identity', label: 'Identity' }] : []),
    { id: 'screening', label: 'Screening', badge: openMatches, attention: true },
    ...(d.questionnaireResponse || hasStep('questionnaire')
      ? [{ id: 'questionnaire', label: 'Questionnaire' }]
      : []),
    ...(d.deviceIpReport || (hasStep('device_ip') && !closed) ? [{ id: 'device', label: 'Device' }] : []),
    { id: 'evidence', label: 'Sources', badge: d.evidence.filter((ev) => !ev.earlierRun).length },
    { id: 'notes', label: 'Notes', badge: d.notes.length },
    { id: 'activity', label: 'Activity' },
    { id: 'trace', label: 'Agent trace' },
  ];

  return (
    <div className="pb-16" data-testid="case-detail-page">
      <div ref={setHeaderEl}>
        <CaseHeader
          data={d}
          userId={me.user.id}
          abilities={ab}
          composing={composing}
          exporting={exporting}
          onCompose={compose}
          onComposed={(mode) => {
            setComposing(null);
            setNotice(
              mode === 'request_info'
                ? 'Request sent. The applicant sees your message the next time they open their link.'
                : mode === 'withdraw'
                  ? 'Case withdrawn.'
                  : mode === 'rerun'
                    ? 'Checks started again. Their results appear here when they finish.'
                    : '',
            );
            void reload();
          }}
          onStale={() => void reload()}
          onExport={exportCase}
        />
      </div>

      <div className="sticky top-13 z-20 border-b border-border bg-white/90 px-4 py-2 backdrop-blur-sm sm:px-6">
        <div className="mx-auto flex max-w-6xl items-center gap-3">
          <div className="min-w-0 flex-1">
            <SectionNav links={links} />
          </div>
          <div className="hidden lg:block">
            {!composing && !headerInView && (
              <ActionButtons abilities={ab} placement="sticky" onCompose={compose} />
            )}
          </div>
        </div>
      </div>

      <EvidenceLightboxProvider caseId={id} evidence={d.evidence}>
        <div className="mx-auto max-w-6xl space-y-8 px-4 pt-6 sm:px-6">
          {notice && (
            <p
              className="fade-in rounded-lg bg-ink-50 px-3.5 py-2 text-[13px] text-ink-700"
              role={exportNeedsStepUp ? 'alert' : 'status'}
              data-testid="case-notice"
            >
              {notice}
            </p>
          )}
          {exportNeedsStepUp && (
            <StepUpBanner
              active={false}
              hasPassword={hasPassword(me)}
              onConfirmed={() => {
                setExportStepUpCaseId(null);
                setNotice('Identity confirmed. Choose Export again to download the archive.');
              }}
            />
          )}
          <NotSetUpBanner checks={d.checks} canManage={canManage} />
          <SummarySection data={d} investigating={investigating} onCite={cite} />
          <PropertiesSection data={d} />
          {business && <CompanySection caseId={id} data={d} />}
          {showIdentity && <IdentitySection caseId={id} data={d} />}
          <ScreeningSection caseId={id} data={d} canAct={canAct} onChanged={reload} />
          {links.some((l) => l.id === 'questionnaire') && <QuestionnaireSection data={d} />}
          {links.some((l) => l.id === 'device') && (
            <Section id="device" title="Device and network">
              <DeviceIpPanel report={d.deviceIpReport} />
            </Section>
          )}
          <EvidenceSection
            caseId={id}
            data={d}
            openId={openEvidence}
            onToggle={(evId) => setOpenEvidence(openEvidence === evId ? null : evId)}
          />
          <NotesSection caseId={id} data={d} onChanged={reload} />
          <ActivitySection caseId={id} data={d} />
          <Section
            id="trace"
            title="Agent trace"
            aside={
              d.agentTraces.length > 0 ? (
                <button
                  type="button"
                  onClick={() => setShowTrace(!showTrace)}
                  aria-expanded={showTrace}
                  data-testid="trace-toggle"
                  className="btn-press flex items-center gap-1 rounded-lg px-2.5 py-1 text-[12.5px] font-medium text-brand hover:bg-brand-soft"
                >
                  {showTrace ? 'Hide' : `Show the ${d.agentTraces.length} steps`}
                  <ChevronDown
                    size={14}
                    className={`transition-transform ${showTrace ? 'rotate-180' : ''}`}
                  />
                </button>
              ) : undefined
            }
          >
            {showTrace || d.agentTraces.length === 0 ? (
              <AgentTracePanel run={d.agentRun} traces={d.agentTraces} />
            ) : (
              <p className="text-[12.5px] text-ink-500">
                Every step the agent took, with the tool it called and what came back.
              </p>
            )}
          </Section>
          <p className="hidden text-center text-[11.5px] text-ink-500 lg:block">
            Shortcuts: <kbd className="font-mono">A</kbd> approve · <kbd className="font-mono">D</kbd> decline
            · <kbd className="font-mono">R</kbd> request info · <kbd className="font-mono">N</kbd> note
          </p>
        </div>
      </EvidenceLightboxProvider>

      {!composing && !headerInView && (ab.decide || ab.secondApprove) && (
        <div className="fade-in fixed inset-x-0 bottom-0 z-30 flex justify-end border-t border-border bg-white/95 px-4 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] backdrop-blur-sm lg:hidden">
          <ActionButtons abilities={ab} placement="dock" onCompose={compose} />
        </div>
      )}
    </div>
  );
}
