import { useState, type FormEvent } from 'react';
import { ExternalLink, Loader2, ShieldCheck, ShieldQuestion } from 'lucide-react';
import {
  hasUnscreenedNames,
  isOpenScreeningStatus,
  screeningAnswers,
  SCREENING_RESOLUTION_STATES,
} from '@openkyc/core/browser';
import { ApiError, apiFetch } from '../../lib/api.ts';
import { plural } from '../../lib/text.ts';
import {
  LikelyNotAMatch,
  listCategoryLabel,
  MatchStatusChip,
  subjectRoleLabel,
} from '../screening/match-status.tsx';
import { CheckHeading } from './CheckStatus.tsx';
import { Citations } from './Citations.tsx';
import { ModelAnswers } from './ModelAnswers.tsx';
import { Section } from './Section.tsx';
import { isClosed, type CaseDetailPayload, type ScreeningMatchRow } from './types.ts';

const isOpen = (m: ScreeningMatchRow) => isOpenScreeningStatus(m.status);

type Resolution = 'false_positive' | 'confirmed_match' | 'escalated';

const RESOLUTIONS: Record<Resolution, { button: string; confirm: string; prompt: string; danger: boolean }> =
  {
    false_positive: {
      button: 'Not a match',
      confirm: 'Mark as not a match',
      prompt: 'What tells them apart? For example a different birth year or nationality.',
      danger: false,
    },
    confirmed_match: {
      button: 'Confirm match',
      confirm: 'Confirm match',
      prompt: 'What confirms this is the same person or company?',
      danger: true,
    },
    escalated: {
      button: 'Escalate',
      confirm: 'Escalate',
      prompt: 'What should a senior reviewer look at?',
      danger: false,
    },
  };

function Party({
  label,
  name,
  year,
  nationality,
}: {
  label: string;
  name: string;
  year: number | null;
  nationality: string | null;
}) {
  return (
    <div className="min-w-0 rounded-lg bg-ink-50 p-2.5">
      <p className="text-[11px] text-ink-500">{label}</p>
      <p className="mt-0.5 font-medium break-words text-ink-900">{name}</p>
      <p className="text-[12px] text-ink-500">
        {year ? `Born ${year}` : 'Birth year not known'}
        {nationality ? ` · ${nationality}` : ''}
      </p>
    </div>
  );
}

/** A list's own page for an entry, when the list gave one that a browser can open. */
function listEntryUrl(raw: string | null | undefined): string | null {
  if (!raw) return null;
  try {
    const url = new URL(raw);
    return url.protocol === 'https:' || url.protocol === 'http:' ? url.href : null;
  } catch {
    return null;
  }
}

function MatchCard({
  caseId,
  match,
  canAct,
  onResolved,
}: {
  caseId: string;
  match: ScreeningMatchRow;
  canAct: boolean;
  onResolved: () => Promise<unknown>;
}) {
  const [choice, setChoice] = useState<Resolution | null>(null);
  const [reason, setReason] = useState('');
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  // A resolved match can be resolved again while the case is still being reviewed.
  const [changing, setChanging] = useState(false);
  const open = isOpen(match);
  const sourceUrl = listEntryUrl(match.sourceUrl);
  const stop = () => {
    if (pending) return;
    setChoice(null);
    setChanging(false);
    setError('');
  };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!choice || reason.trim().length < 3) return;
    setPending(true);
    setError('');
    try {
      await apiFetch(`/api/v1/cases/${caseId}/screening/${match.id}/resolve`, {
        method: 'POST',
        body: JSON.stringify({ status: choice, reason: reason.trim() }),
      });
      // The buttons stay busy until the case is read again, so the match never shows its old status.
      await onResolved();
      setChoice(null);
      setChanging(false);
      setReason('');
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'That did not go through. Try again.');
      if (e instanceof ApiError && e.status === 409) await onResolved();
    } finally {
      setPending(false);
    }
  };

  return (
    <div data-testid={`possible-match-${match.id}`} className={`p-4 ${open ? 'bg-review-soft/20' : ''}`}>
      <div className="flex flex-wrap items-center gap-2">
        <MatchStatusChip status={match.status} />
        <span className="min-w-0 text-[12px] break-words text-ink-500">
          {match.listName} · {listCategoryLabel(match.listCategory)}
        </span>
        <span className="ml-auto flex flex-wrap items-center justify-end gap-2 font-mono text-[11.5px] text-ink-500 tabular">
          {match.jevFalsePositiveProb !== null && (
            <LikelyNotAMatch probability={match.jevFalsePositiveProb} />
          )}
          name match {Math.round(match.matchScore * 100)}%
        </span>
      </div>
      <div className="mt-3 grid gap-2.5 sm:grid-cols-2">
        <Party
          label={match.subjectRole ? subjectRoleLabel(match.subjectRole) : 'On this case'}
          name={match.subjectName}
          year={match.subjectBirthYear}
          nationality={match.subjectNationality}
        />
        <Party
          label="On the list"
          name={match.matchedName}
          year={match.matchedBirthYear}
          nationality={match.matchedNationality}
        />
      </div>
      <ModelAnswers
        answers={screeningAnswers(match.details['judgment'])}
        testId={`model-answers-${match.id}`}
        className="mt-3"
      />
      {(match.evidenceId || sourceUrl) && (
        <p className="mt-2.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-[12px] text-ink-500">
          <Citations ids={[match.evidenceId]} testIdPrefix={`match-source-${match.id}`} label="Source" />
          {sourceUrl && (
            <a
              href={sourceUrl}
              target="_blank"
              rel="noreferrer noopener"
              data-testid={`match-list-entry-${match.id}`}
              className="inline-flex items-center gap-1 rounded font-medium text-brand underline-offset-4 hover:underline"
            >
              The list’s own entry <ExternalLink size={11} aria-hidden />
              <span className="sr-only">(opens in a new tab)</span>
            </a>
          )}
        </p>
      )}
      {match.resolutionReason && (
        <p className="mt-2.5 text-[12.5px] break-words text-ink-600">
          <span className="text-ink-500">Reason: </span>
          {match.resolutionReason}
          {!open && canAct && !changing && (
            <button
              type="button"
              onClick={() => setChanging(true)}
              data-testid={`change-match-${match.id}`}
              className="btn-press ml-2 rounded font-medium text-brand underline-offset-4 hover:underline"
            >
              Change
            </button>
          )}
        </p>
      )}

      {(open || changing) && canAct && (
        <div className="mt-3">
          <div className="flex flex-wrap gap-2" role="group" aria-label="Resolve this match">
            {(Object.keys(RESOLUTIONS) as Resolution[])
              .filter((r) => r !== match.status)
              .map((r) => (
                <button
                  key={r}
                  type="button"
                  aria-pressed={choice === r}
                  data-testid={
                    r === 'false_positive'
                      ? `dismiss-match-${match.id}`
                      : r === 'confirmed_match'
                        ? `confirm-match-${match.id}`
                        : `escalate-match-${match.id}`
                  }
                  disabled={pending}
                  onClick={() => setChoice(choice === r ? null : r)}
                  className={`btn-press rounded-lg border px-2.5 py-1.5 text-[12.5px] font-medium transition-colors disabled:opacity-50 ${
                    choice === r
                      ? RESOLUTIONS[r].danger
                        ? 'border-declined bg-declined text-white'
                        : 'border-ink-950 bg-ink-950 text-white'
                      : RESOLUTIONS[r].danger
                        ? 'border-declined/30 bg-white text-declined hover:bg-declined-soft'
                        : 'border-border bg-white text-ink-700 hover:bg-ink-50'
                  }`}
                >
                  {RESOLUTIONS[r].button}
                </button>
              ))}
            {changing && !choice && (
              <button
                type="button"
                onClick={stop}
                data-testid={`change-match-cancel-${match.id}`}
                className="btn-press rounded-lg px-2.5 py-1.5 text-[12.5px] font-medium text-ink-600 hover:bg-ink-100"
              >
                Keep it as it is
              </button>
            )}
          </div>
          {choice && (
            <form
              onSubmit={submit}
              className="fade-in mt-3"
              aria-busy={pending}
              onKeyDown={(e) => e.key === 'Escape' && stop()}
            >
              <label className="block text-[12px] font-medium text-ink-600">
                {RESOLUTIONS[choice].prompt}
                <input
                  autoFocus
                  value={reason}
                  maxLength={600}
                  onChange={(e) => setReason(e.target.value)}
                  data-testid={`match-reason-input-${match.id}`}
                  className="mt-1 block w-full rounded-lg border border-border bg-white px-3 py-2 text-[13px] font-normal text-ink-950 transition-colors hover:border-ink-300"
                />
              </label>
              <div className="mt-2 flex items-center gap-2">
                <button
                  type="submit"
                  disabled={pending || reason.trim().length < 3}
                  data-testid={`match-resolve-submit-${match.id}`}
                  aria-busy={pending}
                  className={`btn-press inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-[12.5px] font-medium text-white transition-colors disabled:opacity-40 ${
                    RESOLUTIONS[choice].danger
                      ? 'bg-declined hover:brightness-95'
                      : 'bg-ink-950 hover:bg-ink-800'
                  }`}
                >
                  {pending && <Loader2 size={12} className="animate-spin" aria-hidden />}
                  {RESOLUTIONS[choice].confirm}
                </button>
                <button
                  type="button"
                  onClick={stop}
                  disabled={pending}
                  data-testid={`match-resolve-cancel-${match.id}`}
                  className="btn-press rounded-lg px-2.5 py-1.5 text-[12.5px] font-medium text-ink-600 hover:bg-ink-100 disabled:opacity-50"
                >
                  Cancel
                </button>
                {reason.trim().length < 3 && (
                  <span className="text-[11.5px] text-ink-500">A few words are enough.</span>
                )}
              </div>
              {error && (
                <p
                  role="alert"
                  data-testid={`match-resolve-error-${match.id}`}
                  className="mt-2 text-[12.5px] text-declined"
                >
                  {error}
                </p>
              )}
            </form>
          )}
        </div>
      )}
    </div>
  );
}

/** Sanctions, PEP and watchlist results: each possible match is resolved here, with a reason. */
export function ScreeningSection({
  caseId,
  data,
  canAct,
  onChanged,
}: {
  caseId: string;
  data: CaseDetailPayload;
  canAct: boolean;
  onChanged: () => Promise<unknown>;
}) {
  const screeningChecks = data.checks.filter((c) => c.kind === 'sanctions_pep' || c.kind === 'adverse_media');
  const sanctions = screeningChecks.find((c) => c.kind === 'sanctions_pep');
  const clear = sanctions?.status === 'passed' && !hasUnscreenedNames(sanctions.reasonCodes);
  const matches = data.screeningMatches.toSorted((a, b) => Number(isOpen(b)) - Number(isOpen(a)));
  const open = matches.filter(isOpen).length;
  const canResolve = canAct && SCREENING_RESOLUTION_STATES.includes(data.case.state);

  return (
    <Section
      id="screening"
      title="Screening"
      aside={
        open > 0 ? (
          <span className="text-[12px] font-medium text-review" data-testid="screening-open-count">
            {canResolve ? `${open} to resolve` : plural(open, 'open match', 'open matches')}
          </span>
        ) : undefined
      }
    >
      <div className="surface-card overflow-hidden">
        {screeningChecks.length > 0 && (
          <div className="space-y-3 border-b border-border p-4">
            {screeningChecks.map((check) => (
              <CheckHeading key={check.id} check={check} />
            ))}
          </div>
        )}
        {matches.length === 0 ? (
          <div className="flex items-center gap-3 p-4 text-ink-500" data-testid="screening-empty">
            {clear ? (
              <ShieldCheck size={18} className="shrink-0 text-approved" aria-hidden />
            ) : (
              <ShieldQuestion size={18} className="shrink-0" aria-hidden />
            )}
            {clear
              ? 'No matches were found on the lists screened.'
              : sanctions
                ? 'Screening is incomplete. The absence of matches does not clear this case.'
                : isClosed(data.case.state)
                  ? 'The case closed before screening ran.'
                  : 'Screening runs during the investigation. Possible matches appear here.'}
          </div>
        ) : (
          <div className="divide-y divide-border">
            {matches.map((m) => (
              <MatchCard key={m.id} caseId={caseId} match={m} canAct={canResolve} onResolved={onChanged} />
            ))}
          </div>
        )}
      </div>
    </Section>
  );
}
