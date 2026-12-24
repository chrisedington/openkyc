import { ChevronDown } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { useLocation, useParams } from 'react-router';
import { isAdminRole, isOpenScreeningStatus, REVIEWER_ROLES } from '@openkyc/core/browser';
import { hasPassword, type MePayload } from '../components/AppShell.tsx';
import { caseAbilities } from '../components/case/abilities.ts';
import { AgentTracePanel } from '../components/case/AgentTracePanel.tsx';
import { ActionButtons, CaseHeader } from '../components/case/CaseHeader.tsx';
import { CiteContext, type Cite } from '../components/case/Citations.tsx';
import { CompanySection } from '../components/case/CompanySection.tsx';
import { canConfirmSecondApproval } from '../components/case/SecondReviewerNote.tsx';
import type { ComposerMode } from '../components/case/DecisionComposer.tsx';
import { DeviceIpPanel } from '../components/case/DeviceIpPanel.tsx';
import { EvidenceLightboxProvider } from '../components/case/EvidenceLightbox.tsx';
import { EvidenceSection } from '../components/case/EvidenceSection.tsx';
import { IdentitySection, identityContent } from '../components/case/IdentitySection.tsx';
import { NotesSection } from '../components/case/NotesSection.tsx';
import { NotSetUpBanner } from '../components/case/NotSetUpBanner.tsx';
import { CaseLoadError, CaseSkeleton, noticeFor, StoppedUpdating } from '../components/case/PageStates.tsx';
import { PropertiesSection, propertiesOf } from '../components/case/PropertiesSection.tsx';
import { ActivitySection, QuestionnaireSection } from '../components/case/RecordSections.tsx';
import { ScreeningSection } from '../components/case/ScreeningSection.tsx';
import { Section, SectionNav, type SectionLink } from '../components/case/Section.tsx';
import { SummarySection } from '../components/case/SummarySection.tsx';
import { isClosed, type CaseDetailPayload } from '../components/case/types.ts';
import { useNames } from '../components/case/use-team.ts';
import { focusStepUp, StepUpBanner } from '../components/settings/StepUpBanner.tsx';
import { ApiError, apiFetch, choosingWorkspace } from '../lib/api.ts';
import { modalDialogOpen } from '../lib/dialog.ts';
import { plural } from '../lib/text.ts';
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

/** A timed look that fails once may be a blip; the second in a row is said. A reviewer's own is said at once. */
const MISSES_BEFORE_SAYING = 2;

const isTyping = (target: EventTarget | null) =>
  target instanceof HTMLElement &&
  (target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName));

interface CasePageProps {
  me: MePayload;
  onCrumbs?: (crumbs: string[]) => void;
}

/**
 * One case. Keyed by the case in the address, so everything the page holds for a case (a decision
 * being written, a notice, an open source) goes when the reviewer moves on to the next one.
 */
export function CaseDetailPage(props: CasePageProps) {
  const { id = '' } = useParams();
  return <CasePage key={id} id={id} {...props} />;
}

function CasePage({ id, me, onCrumbs }: CasePageProps & { id: string }) {
  const [load, setLoad] = useState<Load>(LOADING);
  // The requests made for this case, cancelled when the page moves on, so a refresh held while the
  // person chose a workspace is dropped rather than sent again.
  const requests = useRef<AbortController | null>(null);
  // Each read is numbered: one that lands after a newer one was shown is dropped.
  const asked = useRef(0);
  const shown = useRef<{ read: number; data: CaseDetailPayload | null }>({ read: 0, data: null });
  const [misses, setMisses] = useState(0);
  const [composing, setComposing] = useState<ComposerMode | null>(null);
  const [openEvidence, setOpenEvidence] = useState<string | null>(null);
  const [showTrace, setShowTrace] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [exportNeedsStepUp, setExportNeedsStepUp] = useState(false);
  const [notice, setNotice] = useState('');
  const [headerEl, setHeaderEl] = useState<HTMLDivElement | null>(null);
  const [headerInView, setHeaderInView] = useState(true);

  /** Reads the case again and answers with it as it is now shown; null when that is not known. */
  const reload = useCallback(
    async (by: 'timer' | 'person' = 'person'): Promise<CaseDetailPayload | null> => {
      const controller = requests.current;
      if (!controller) return null;
      const read = (asked.current += 1);
      const next = await fetchCase(id, controller.signal);
      if (controller.signal.aborted) return null;
      if (read < shown.current.read) return shown.current.data;
      if (next.state === 'ready') {
        shown.current = { read, data: next.data };
        setLoad(next);
        setMisses(0);
        return next.data;
      }
      // Keep showing the case if a refresh fails, and say that it is no longer kept current.
      setLoad((prev) => (prev.state === 'ready' ? prev : next));
      setMisses((n) => (by === 'timer' ? n + 1 : MISSES_BEFORE_SAYING));
      return null;
    },
    [id],
  );

  useEffect(() => {
    const opened = new AbortController();
    requests.current = opened;
    void reload();
    return () => opened.abort();
  }, [reload]);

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

  // The case is looked at again on a timer while it changes by itself, only while the tab is in
  // view, and once more when the tab comes back into view.
  const every = caseState ? POLL_MS[caseState] : undefined;
  const poll = useCallback(() => void reload('timer'), [reload]);
  usePolling(poll, every, true);
  useEffect(() => {
    if (!every) return;
    const cameBack = () => {
      if (document.visibilityState === 'visible' && !choosingWorkspace()) poll();
    };
    document.addEventListener('visibilitychange', cameBack);
    return () => document.removeEventListener('visibilitychange', cameBack);
  }, [every, poll]);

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
  const nameOf = useNames(me.user.id);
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

  // Any finding on the page cites its source the way the recommendation does: the source opens in
  // place, in Sources.
  const evidence = data?.evidence;
  const cite = useMemo<Cite>(() => {
    const numbers = new Map((evidence ?? []).map((ev) => [ev.id, ev.citationNumber]));
    return {
      numberOf: (evidenceId) => numbers.get(evidenceId),
      open: (evidenceId) => {
        setOpenEvidence(evidenceId);
        requestAnimationFrame(() =>
          document
            .getElementById(`evidence-${evidenceId}`)
            ?.scrollIntoView({ behavior: 'smooth', block: 'start' }),
        );
      },
    };
  }, [evidence]);

  const exportCase = async () => {
    setExporting(true);
    try {
      // Recorded in the audit log, so it runs only when asked: never held and sent again later.
      const bundle = await apiFetch<Record<string, unknown>>(`/api/v1/cases/${id}/export`, { action: true });
      setExportNeedsStepUp(false);
      const url = URL.createObjectURL(
        new Blob([JSON.stringify(bundle, null, 2)], { type: 'application/json' }),
      );
      const a = document.createElement('a');
      a.href = url;
      a.download = `${data?.case.referenceCode ?? id}-export.json`;
      a.click();
      URL.revokeObjectURL(url);
      setNotice('Export downloaded. The audit log records it.');
    } catch (e) {
      if (e instanceof ApiError && e.code === 'step_up_required') {
        flushSync(() => setExportNeedsStepUp(true));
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
      <CaseLoadError
        message={load.message}
        notFound={load.notFound}
        onRetry={() => {
          setLoad(LOADING);
          void reload();
        }}
      />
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
  const stoppedUpdating = misses >= MISSES_BEFORE_SAYING;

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
  const sections = new Set(links.map((l) => l.id));

  return (
    <div className="pb-24 lg:pb-16" data-testid="case-detail-page">
      <div ref={setHeaderEl}>
        <CaseHeader
          data={d}
          userId={me.user.id}
          nameOf={nameOf}
          abilities={ab}
          composing={composing}
          exporting={exporting}
          onCompose={compose}
          onComposed={async (mode) => {
            // The composer stays busy until the case is read again, so the header never shows the
            // state the decision just left.
            const now = await reload();
            setComposing(null);
            setNotice(noticeFor(mode, now?.case.state));
          }}
          onStale={() => void reload()}
          onExport={() => void exportCase()}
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
        <CiteContext value={cite}>
          {/* Padding outside the measure, as in the header, so the sections line up with it. */}
          <div className="px-4 pt-6 sm:px-6">
            <div className="mx-auto max-w-6xl space-y-8">
              {stoppedUpdating && <StoppedUpdating onRetry={reload} />}
              {/* Always on the page so a notice is read out; it takes no room while it is empty. */}
              <div aria-live="polite" className="empty:mb-0">
                {notice && (
                  <p
                    className="fade-in rounded-lg bg-ink-50 px-3.5 py-2 text-[13px] text-ink-700"
                    role={exportNeedsStepUp ? 'alert' : undefined}
                    data-testid="case-notice"
                  >
                    {notice}
                  </p>
                )}
              </div>
              {exportNeedsStepUp && (
                <StepUpBanner
                  active={false}
                  hasPassword={hasPassword(me)}
                  onConfirmed={() => {
                    setExportNeedsStepUp(false);
                    setNotice('Identity confirmed. Choose Export again to download the archive.');
                  }}
                />
              )}
              <NotSetUpBanner checks={d.checks} canManage={canManage} />
              <SummarySection data={d} investigating={investigating} sections={sections} />
              <PropertiesSection data={d} />
              {business && <CompanySection caseId={id} data={d} />}
              {showIdentity && <IdentitySection caseId={id} data={d} />}
              <ScreeningSection caseId={id} data={d} canAct={canAct} onChanged={reload} />
              {sections.has('questionnaire') && <QuestionnaireSection data={d} />}
              {sections.has('device') && (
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
              <ActivitySection caseId={id} data={d} nameOf={nameOf} />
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
                      {showTrace ? 'Hide' : `Show the ${plural(d.agentTraces.length, 'step', 'steps')}`}
                      <ChevronDown
                        size={14}
                        className={`transition-transform ${showTrace ? 'rotate-180' : ''}`}
                        aria-hidden
                      />
                    </button>
                  ) : undefined
                }
              >
                {showTrace || d.agentTraces.length === 0 ? (
                  <AgentTracePanel
                    run={d.agentRun}
                    traces={d.agentTraces}
                    investigating={investigating}
                    closed={closed}
                  />
                ) : (
                  <p className="text-[12.5px] text-ink-500">
                    Every step the agent took, with the tool it called and what came back.
                  </p>
                )}
              </Section>
              <p
                className="hidden text-center text-[11.5px] text-ink-500 lg:block"
                data-testid="case-shortcuts"
              >
                {ab.decide ? 'Shortcuts: ' : 'Shortcut: '}
                {ab.decide && (
                  <>
                    <kbd className="font-mono">A</kbd> approve · <kbd className="font-mono">D</kbd> decline ·{' '}
                    {ab.requestable.length > 0 && (
                      <>
                        <kbd className="font-mono">R</kbd> request info ·{' '}
                      </>
                    )}
                  </>
                )}
                <kbd className="font-mono">N</kbd> note
              </p>
            </div>
          </div>
        </CiteContext>
      </EvidenceLightboxProvider>

      {!composing && !headerInView && (ab.decide || ab.secondApprove) && (
        <div className="fade-in fixed inset-x-0 bottom-0 z-30 flex justify-end border-t border-border bg-white/95 px-4 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] backdrop-blur-sm lg:hidden">
          <ActionButtons abilities={ab} placement="dock" onCompose={compose} />
        </div>
      )}
    </div>
  );
}
