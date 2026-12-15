import { useState, type FormEvent } from 'react';
import { Loader2, ShieldCheck } from 'lucide-react';
import { ApiError, apiFetch } from '../../lib/api.ts';
import { StatusChip } from '../StatusChip.tsx';
import { CheckHeading } from './CheckStatus.tsx';
import { humanizeKey } from './DataView.tsx';
import { Section } from './Section.tsx';
import { isClosed, type CaseDetailPayload, type ScreeningMatchRow } from './types.ts';

const isOpen = (m: ScreeningMatchRow) => m.status === 'pending' || m.status === 'escalated';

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

const MATCH_STATUS: Record<string, { label: string; tone: 'approved' | 'declined' | 'review' }> = {
  false_positive: { label: 'Not a match', tone: 'approved' },
  confirmed_match: { label: 'Confirmed match', tone: 'declined' },
  escalated: { label: 'Escalated', tone: 'review' },
  pending: { label: 'Needs a person', tone: 'review' },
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
      <p className="text-[11px] text-ink-400">{label}</p>
      <p className="mt-0.5 truncate font-medium text-ink-900">{name}</p>
      <p className="text-[12px] text-ink-500">
        {year ? `Born ${year}` : 'Birth year not known'}
        {nationality ? ` · ${nationality}` : ''}
      </p>
    </div>
  );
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
  onResolved: () => Promise<void>;
}) {
  const [choice, setChoice] = useState<Resolution | null>(null);
  const [reason, setReason] = useState('');
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const open = isOpen(match);
  const status = MATCH_STATUS[match.status] ?? { label: match.status, tone: 'review' as const };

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
      setChoice(null);
      setReason('');
      await onResolved();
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
        <StatusChip tone={status.tone} size="xs">
          {status.label}
        </StatusChip>
        <span className="text-[12px] text-ink-500">
          {match.listName} · {match.listCategory}
        </span>
        <span className="ml-auto flex items-center gap-2 font-mono text-[11.5px] text-ink-500 tabular">
          {match.jevFalsePositiveProb !== null && (
            <span
              className="rounded-md bg-agent-soft px-1.5 py-0.5 text-agent"
              title="The decision model's estimate that this is not the same person. A person decides."
            >
              likely not a match {Math.round(match.jevFalsePositiveProb * 100)}%
            </span>
          )}
          name match {Math.round(match.matchScore * 100)}%
        </span>
      </div>
      <div className="mt-3 grid grid-cols-2 gap-2.5">
        <Party
          label={match.subjectRole ? humanizeKey(match.subjectRole) : 'Subject'}
          name={match.subjectName}
          year={match.subjectBirthYear}
          nationality={match.subjectNationality}
        />
        <Party
          label="List entry"
          name={match.matchedName}
          year={match.matchedBirthYear}
          nationality={match.matchedNationality}
        />
      </div>
      {match.resolutionReason && (
        <p className="mt-2.5 text-[12.5px] text-ink-600">
          <span className="text-ink-400">Reason: </span>
          {match.resolutionReason}
        </p>
      )}

      {open && canAct && (
        <div className="mt-3">
          <div className="flex flex-wrap gap-2" role="group" aria-label="Resolve this match">
            {(Object.keys(RESOLUTIONS) as Resolution[])
              .filter((r) => !(r === 'escalated' && match.status === 'escalated'))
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
                  onClick={() => setChoice(choice === r ? null : r)}
                  className={`btn-press rounded-lg border px-2.5 py-1.5 text-[12.5px] font-medium ${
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
          </div>
          {choice && (
            <form
              onSubmit={submit}
              className="fade-in mt-3"
              onKeyDown={(e) => e.key === 'Escape' && setChoice(null)}
            >
              <label className="block text-[12px] font-medium text-ink-600">
                {RESOLUTIONS[choice].prompt}
                <input
                  autoFocus
                  value={reason}
                  maxLength={600}
                  onChange={(e) => setReason(e.target.value)}
                  data-testid={`match-reason-input-${match.id}`}
                  className="mt-1 block w-full rounded-lg border border-border bg-white px-3 py-2 text-[13px] font-normal text-ink-950"
                />
              </label>
              <div className="mt-2 flex items-center gap-2">
                <button
                  type="submit"
                  disabled={pending || reason.trim().length < 3}
                  data-testid={`match-resolve-submit-${match.id}`}
                  className={`btn-press inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-[12.5px] font-medium text-white disabled:opacity-40 ${
                    RESOLUTIONS[choice].danger ? 'bg-declined' : 'bg-ink-950'
                  }`}
                >
                  {pending && <Loader2 size={12} className="animate-spin" />}
                  {RESOLUTIONS[choice].confirm}
                </button>
                <button
                  type="button"
                  onClick={() => setChoice(null)}
                  className="btn-press rounded-lg px-2.5 py-1.5 text-[12.5px] font-medium text-ink-600 hover:bg-ink-100"
                >
                  Cancel
                </button>
              </div>
              {error && (
                <p role="alert" className="mt-2 text-[12.5px] text-declined">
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
  onChanged: () => Promise<void>;
}) {
  const screeningChecks = data.checks.filter((c) => c.kind === 'sanctions_pep' || c.kind === 'adverse_media');
  const matches = data.screeningMatches.toSorted((a, b) => Number(isOpen(b)) - Number(isOpen(a)));
  const open = matches.filter(isOpen).length;

  return (
    <Section
      id="screening"
      title="Screening"
      aside={
        open > 0 ? <span className="text-[12px] font-medium text-review">{open} to resolve</span> : undefined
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
            <ShieldCheck size={18} className="shrink-0 text-approved" />
            {screeningChecks.length > 0
              ? 'No one in this case is on the lists screened.'
              : isClosed(data.case.state)
                ? 'The case closed before screening ran.'
                : 'Screening runs during the investigation. Possible matches appear here.'}
          </div>
        ) : (
          <div className="divide-y divide-border">
            {matches.map((m) => (
              <MatchCard key={m.id} caseId={caseId} match={m} canAct={canAct} onResolved={onChanged} />
            ))}
          </div>
        )}
      </div>
    </Section>
  );
}
