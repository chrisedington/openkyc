import { AlertCircle, CheckCircle2, Lock, Save, Undo2 } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { ApiError } from '../lib/api.ts';
import { plural } from '../lib/text.ts';

/** What the last publish did, and to which item, so it is shown only while that item is on screen. */
type Notice = { ok: boolean; text: string; slug: string };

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

  const publish = async <T extends { slug: string; name: string; version: number }>(
    slug: string,
    send: () => Promise<T>,
  ): Promise<T | null> => {
    setBusy(true);
    setNotice(null);
    try {
      const row = await send();
      setNotice({
        ok: true,
        slug: row.slug,
        text: `Published ${row.name} v${row.version}. New cases use it; open cases keep the version they started with.`,
      });
      return row;
    } catch (e) {
      if (e instanceof ApiError && e.code === 'step_up_required') onStepUpNeeded();
      const why = e instanceof ApiError ? e.message : 'Check your connection and try again.';
      setNotice({ ok: false, slug, text: `Not published. ${why}` });
      return null;
    } finally {
      setBusy(false);
    }
  };

  /** The next edit makes the last result old news. */
  const clearNotice = useCallback(() => setNotice(null), []);
  /** The result to show beside the item on screen: only its own. */
  const noticeFor = (slug: string | undefined) => (notice && notice.slug === slug ? notice : null);

  return { busy, noticeFor, clearNotice, publish };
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
        <Lock size={13} className="shrink-0" aria-hidden /> An owner or admin publishes changes
      </span>
    );
  }
  return (
    <button
      type="button"
      disabled={props.busy || props.disabled}
      aria-busy={props.busy}
      onClick={props.onPublish}
      data-testid={props.testId}
      // One width for every label, so the button never moves when there is something to publish.
      className="btn-press flex min-w-[9.25rem] items-center justify-center gap-1.5 rounded-xl bg-ink-950 px-3.5 py-2 text-[13px] font-medium whitespace-nowrap text-white transition-colors enabled:hover:bg-ink-800 disabled:cursor-default disabled:bg-ink-100 disabled:text-ink-500"
    >
      <Save size={14} aria-hidden /> {props.busy ? 'Publishing…' : props.label}
    </button>
  );
}

/** "Publish v3" once there is something to publish; until then the button says there is nothing. */
export const publishLabel = (changed: boolean, version: number) =>
  changed ? `Publish v${version + 1}` : 'No changes';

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
      <Icon size={14} className="mt-[3px] shrink-0" aria-hidden />
      {notice.text}
    </p>
  );
}

/** Says how many things stop the item being published. Each is marked where it is, with why. */
export function PublishBlocked({ count, testId }: { count: number; testId: string }) {
  if (count === 0) return null;
  return (
    <p
      role="alert"
      data-testid={testId}
      className="flex items-start gap-2 text-[12.5px] leading-relaxed text-declined"
    >
      <AlertCircle size={14} className="mt-[3px] shrink-0" aria-hidden />
      {count === 1
        ? 'Fix the one thing marked below before publishing.'
        : `Fix the ${plural(count, 'thing', 'things')} marked below before publishing.`}
    </p>
  );
}

/**
 * Says the item being edited has changes that are not published yet, with a way to drop them. It sits in
 * a line of small text, and Discard's padding does not make that line taller.
 */
export function UnpublishedChanges({
  onDiscard,
  disabled,
  testId,
}: {
  onDiscard: () => void;
  disabled?: boolean;
  testId: string;
}) {
  return (
    <span className="fade-in inline-flex items-center gap-1.5 text-[12.5px] text-review" data-testid={testId}>
      <span className="size-1.5 shrink-0 rounded-full bg-review" aria-hidden />
      Unpublished changes
      <button
        type="button"
        onClick={onDiscard}
        disabled={disabled}
        data-testid={`${testId}-discard`}
        className="btn-press -my-1 rounded-lg px-2 py-1 font-medium text-ink-600 transition-colors enabled:hover:bg-ink-100 enabled:hover:text-ink-950 disabled:opacity-60"
      >
        Discard
      </button>
    </span>
  );
}

const UNDO_MS = 8000;

/**
 * Shown in the place of "Unpublished changes" for a few seconds after Discard: the edits are gone
 * from the editor, and one press brings them back. The keyboard goes to Undo when Discard, which
 * had it, has left the page, and on to `after()` when the offer ends.
 */
export function DiscardedChanges({
  onUndo,
  onForget,
  after,
  testId,
}: {
  onUndo: () => void;
  onForget: () => void;
  /** Where the keyboard goes when the offer ends while it is on Undo. */
  after: () => HTMLElement | null | undefined;
  testId: string;
}) {
  const undo = useRef<HTMLButtonElement>(null);
  const forget = useRef(onForget);
  const next = useRef(after);
  useEffect(() => {
    forget.current = onForget;
    next.current = after;
  });
  useEffect(() => {
    const active = document.activeElement;
    if (!active || active === document.body) undo.current?.focus({ preventScroll: true });
    const timer = window.setTimeout(() => {
      if (document.activeElement === undo.current) next.current()?.focus({ preventScroll: true });
      forget.current();
    }, UNDO_MS);
    return () => window.clearTimeout(timer);
  }, []);
  return (
    <span
      role="status"
      className="fade-in inline-flex items-center gap-1.5 text-[12.5px] text-ink-600"
      data-testid={testId}
    >
      Changes discarded
      <button
        ref={undo}
        type="button"
        onClick={onUndo}
        data-testid={`${testId}-undo`}
        className="btn-press -my-1 inline-flex items-center gap-1 rounded-lg px-2 py-1 font-medium text-brand transition-colors hover:bg-brand-soft"
      >
        <Undo2 size={12} aria-hidden /> Undo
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
