import { useRef, useState, type FormEvent } from 'react';
import { Loader2, MessageSquare } from 'lucide-react';
import { NOTE_MAX_LENGTH } from '@openkyc/core/browser';
import { ApiError, apiFetch } from '../../lib/api.ts';
import { formatMoment } from '../../lib/time.ts';
import { useGrowToFit } from '../../lib/use-grow-to-fit.ts';
import { Section } from './Section.tsx';
import type { CaseDetailPayload } from './types.ts';

type Note = CaseDetailPayload['notes'][number];

// A note longer than this starts folded, so a letter sent in through the API does not fill the page.
const FOLD_AFTER_CHARACTERS = 600;
const FOLD_AFTER_LINES = 8;
// The count of characters left appears once a note is this close to the limit.
const SHOW_REMAINING_WITHIN = 500;

function NoteText({ note }: { note: Note }) {
  const [open, setOpen] = useState(false);
  const long = note.body.length > FOLD_AFTER_CHARACTERS || note.body.split('\n').length > FOLD_AFTER_LINES;
  const textId = `note-text-${note.id}`;
  return (
    <>
      <p
        id={textId}
        className={`mt-0.5 whitespace-pre-wrap break-words text-ink-800 ${long && !open ? 'line-clamp-6' : ''}`}
      >
        {note.body}
      </p>
      {long && (
        <button
          type="button"
          aria-expanded={open}
          aria-controls={textId}
          onClick={() => setOpen((was) => !was)}
          data-testid={`note-toggle-${note.id}`}
          className="mt-1 rounded text-[12px] font-medium text-brand underline decoration-brand/40 underline-offset-2 hover:decoration-brand"
        >
          {open ? 'Show less' : 'Show all'}
        </button>
      )}
    </>
  );
}

export function NotesSection({
  caseId,
  data,
  onChanged,
}: {
  caseId: string;
  data: CaseDetailPayload;
  onChanged: () => Promise<unknown>;
}) {
  const [body, setBody] = useState('');
  const input = useRef<HTMLTextAreaElement>(null);
  useGrowToFit(input);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const remaining = NOTE_MAX_LENGTH - body.length;

  const add = async (event?: FormEvent) => {
    event?.preventDefault();
    if (!body.trim() || pending) return;
    setPending(true);
    setError('');
    try {
      await apiFetch(`/api/v1/cases/${caseId}/notes`, {
        method: 'POST',
        body: JSON.stringify({ body: body.trim() }),
      });
      setBody('');
      await onChanged();
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'The note was not saved. Try again.');
    } finally {
      setPending(false);
    }
  };

  return (
    <Section id="notes" title="Notes">
      <div className="surface-card p-4">
        <form onSubmit={add}>
          <label htmlFor="case-note-input" className="sr-only">
            New note
          </label>
          <textarea
            ref={input}
            id="case-note-input"
            rows={2}
            value={body}
            maxLength={NOTE_MAX_LENGTH}
            onChange={(e) => setBody(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) void add(e);
            }}
            placeholder="Add a note for other reviewers. The applicant never sees it."
            data-testid="case-note-input"
            className="block max-h-80 min-h-16 w-full resize-y field-sizing-content rounded-lg border border-border bg-white px-3 py-2 text-[13px] text-ink-950 transition-colors placeholder:text-ink-500 hover:border-border-strong focus:border-brand"
          />
          <div className="mt-2 flex items-center gap-3">
            {remaining <= SHOW_REMAINING_WITHIN ? (
              <span className="tabular text-[11.5px] text-ink-500" data-testid="case-note-remaining">
                {remaining.toLocaleString()} characters left
              </span>
            ) : (
              <span className="hidden text-[11.5px] text-ink-500 sm:inline">⌘↵ to add</span>
            )}
            <button
              type="submit"
              disabled={!body.trim() || pending}
              data-testid="add-note-button"
              className="btn-press ml-auto inline-flex items-center gap-1.5 rounded-lg bg-ink-950 px-3.5 py-1.5 text-[13px] font-medium text-white disabled:opacity-40"
            >
              {pending && <Loader2 size={13} className="animate-spin" />}
              Add note
            </button>
          </div>
        </form>
        {error && (
          <p role="alert" className="mt-2 text-[12.5px] text-declined" data-testid="case-note-error">
            {error}
          </p>
        )}
        {data.notes.length === 0 ? (
          <p className="mt-3 flex items-center gap-2 text-[12.5px] text-ink-500">
            <MessageSquare size={14} aria-hidden="true" /> No notes yet. Notes stay with the case for your
            team.
          </p>
        ) : (
          <ul className="mt-3 space-y-2">
            {data.notes.map((n) => (
              <li key={n.id} className="fade-in rounded-lg bg-ink-50 px-3 py-2.5" data-testid="case-note">
                <p className="flex justify-between gap-3 text-[11.5px] text-ink-500">
                  <span className="font-medium text-ink-700">{n.authorName ?? 'Through the API'}</span>
                  <time dateTime={n.createdAt} className="shrink-0 tabular">
                    {formatMoment(n.createdAt)}
                  </time>
                </p>
                <NoteText note={n} />
              </li>
            ))}
          </ul>
        )}
      </div>
    </Section>
  );
}
