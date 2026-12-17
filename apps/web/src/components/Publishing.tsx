import { AlertCircle, CheckCircle2, Lock, Save } from 'lucide-react';
import { useState } from 'react';
import { ApiError } from '../lib/api.ts';

type Notice = { ok: boolean; text: string };

/** A list holds the newest version of each slug: the one just published takes its slug's place. */
export const withPublished = <T extends { slug: string }>(rows: T[], row: T): T[] =>
  rows.some((r) => r.slug === row.slug) ? rows.map((r) => (r.slug === row.slug ? row : r)) : [...rows, row];

/**
 * Publishing a flow, questionnaire or policy makes a version every case opened afterwards uses.
 * Says what happened either way, and hands back the published row so the editor stays on it.
 */
export function usePublish(onStepUpNeeded: () => void) {
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<Notice | null>(null);

  const publish = async <T extends { slug: string; version: number }>(
    send: () => Promise<T>,
  ): Promise<T | null> => {
    setBusy(true);
    setNotice(null);
    try {
      const row = await send();
      setNotice({
        ok: true,
        text: `Published ${row.slug} v${row.version}. New cases use it; open cases keep the version they started with.`,
      });
      return row;
    } catch (e) {
      if (e instanceof ApiError && e.code === 'step_up_required') onStepUpNeeded();
      const why = e instanceof ApiError ? e.message : 'Check your connection and try again.';
      setNotice({ ok: false, text: `Not published. ${why}` });
      return null;
    } finally {
      setBusy(false);
    }
  };

  return { busy, notice, publish };
}

/** The publish button for an admin; anyone else is told who publishes, instead of a button that fails. */
export function PublishButton(props: {
  canPublish: boolean;
  busy: boolean;
  /** Nothing to publish yet, or something to fix first. */
  disabled?: boolean;
  label: string;
  testId: string;
  onPublish: () => void;
}) {
  if (!props.canPublish) {
    return (
      <span
        data-testid={`${props.testId}-admins-only`}
        className="flex items-center gap-1.5 rounded-xl bg-ink-50 px-3 py-2 text-[12.5px] text-ink-600"
      >
        <Lock size={13} className="shrink-0" /> An owner or admin publishes changes
      </span>
    );
  }
  return (
    <button
      type="button"
      disabled={props.busy || props.disabled}
      onClick={props.onPublish}
      data-testid={props.testId}
      className="btn-press flex items-center gap-1.5 rounded-xl bg-ink-950 px-3.5 py-2 text-[13px] font-medium text-white enabled:hover:bg-ink-800 disabled:cursor-default disabled:bg-ink-200 disabled:text-ink-500"
    >
      <Save size={14} /> {props.busy ? 'Publishing…' : props.label}
    </button>
  );
}

export function PublishNotice({ notice, testId }: { notice: Notice | null; testId: string }) {
  if (!notice) return null;
  const Icon = notice.ok ? CheckCircle2 : AlertCircle;
  return (
    <p
      role={notice.ok ? 'status' : 'alert'}
      data-testid={notice.ok ? testId : `${testId}-error`}
      className={`fade-in flex items-start gap-2 rounded-xl px-3.5 py-2 text-[13px] ${
        notice.ok ? 'bg-approved-soft text-approved' : 'bg-declined-soft text-declined'
      }`}
    >
      <Icon size={14} className="mt-[3px] shrink-0" />
      {notice.text}
    </p>
  );
}

/**
 * Says the item being edited has changes that are not published yet, with a way to drop them. It sits in
 * a line of small text, and Discard's padding does not make that line taller.
 */
export function UnpublishedChanges({ onDiscard, testId }: { onDiscard: () => void; testId: string }) {
  return (
    <span className="fade-in inline-flex items-center gap-1.5 text-[12.5px] text-review" data-testid={testId}>
      <span className="size-1.5 shrink-0 rounded-full bg-review" aria-hidden />
      Unpublished changes
      <button
        type="button"
        onClick={onDiscard}
        data-testid={`${testId}-discard`}
        className="-my-1 rounded-lg px-2 py-1 font-medium text-ink-600 transition-colors hover:bg-ink-50 hover:text-ink-950"
      >
        Discard
      </button>
    </span>
  );
}

/** Marks a row in a list of published items whose item has changes not published yet. */
export function ChangedMark({ testId }: { testId: string }) {
  return (
    <span
      data-testid={testId}
      title="Unpublished changes"
      className="size-1.5 shrink-0 rounded-full bg-review"
    >
      <span className="sr-only">Unpublished changes</span>
    </span>
  );
}
