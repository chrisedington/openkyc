import {
  useId,
  useImperativeHandle,
  useRef,
  useState,
  type DragEvent,
  type FormEvent,
  type Ref,
} from 'react';
import { AlertCircle, CheckCircle2, FileUp, Loader2, X } from 'lucide-react';
import {
  SANCTIONS_CSV_COLUMNS,
  type SanctionsImportResponse,
  type SanctionsListView,
} from '@openkyc/core/browser';
import { ApiError, apiFetch } from '../../lib/api.ts';
import { plural } from '../../lib/text.ts';

/** The server refuses anything bigger, so say so before reading the file. */
const MAX_BYTES = 5_000_000;
const TEMPLATE =
  `${SANCTIONS_CSV_COLUMNS.join(',')}\n` +
  '1001,Invented Person,individual,FIXTURE,UTO,1961\n' +
  '1002,Invented Trading Co,entity,FIXTURE,,\n';

type Outcome = { ok: true; name: string; answer: SanctionsImportResponse } | { ok: false; message: string };

/** What the page asks of the form from a list's row. */
export interface ImportListHandle {
  /** Names the list in the form, drops a file chosen for another list, and opens the file picker. */
  replace: (name: string) => void;
  /** After a list is removed: clears what the form holds about that list, and nothing else. */
  forget: (name: string) => void;
}

const skippedSentence = (rows: number[]) => {
  if (rows.length === 0) return '';
  const shown = rows.slice(0, 5).join(', ');
  const more = rows.length > 5 ? ` and ${rows.length - 5} more` : '';
  return ` ${rows.length === 1 ? 'Row' : 'Rows'} ${shown}${more} had no id or no name and ${rows.length === 1 ? 'was' : 'were'} left out.`;
};

// The picker's filter can be turned off, and a drop has none: only a CSV is worth sending.
const isCsv = (file: File) => /\.csv$/i.test(file.name) || file.type === 'text/csv';

const sizeText = (bytes: number) =>
  bytes >= 1_000_000 ? `${(bytes / 1_000_000).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1000))} KB`;

/** Imports a CSV under a name. A name already in use replaces that list, and the form says so first. */
export function ImportListForm(props: {
  lists: SanctionsListView[];
  ref?: Ref<ImportListHandle>;
  onImported: () => void;
}) {
  const [text, setText] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const [notCsv, setNotCsv] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const [dragging, setDragging] = useState(false);
  // dragleave fires on the way into every child, so the zone counts its way in and out.
  const dragDepth = useRef(0);
  const form = useRef<HTMLFormElement>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const nameInput = useRef<HTMLInputElement>(null);
  const inputId = useId();
  const noteId = useId();

  const name = text.trim();
  const existing = props.lists.find((l) => l.name === name);
  // The server keeps one list per name whatever its capitals, and refuses a second spelling.
  const otherSpelling = existing
    ? undefined
    : props.lists.find((l) => l.name.toLowerCase() === name.toLowerCase());
  const tooBig = file !== null && file.size > MAX_BYTES;
  const fileProblem = tooBig
    ? `${file.name} is over 5 MB. Split the list into parts and import each under its own name.`
    : notCsv;
  const missing = pending
    ? ''
    : !name && !file
      ? 'Name the list and choose its CSV file.'
      : !name
        ? 'Name the list.'
        : !file
          ? 'Choose the CSV file to import.'
          : '';

  const choose = (chosen: File | null | undefined) => {
    setOutcome(null);
    if (chosen && !isCsv(chosen)) {
      setFile(null);
      setNotCsv(`${chosen.name} is not a CSV file. Export the list to CSV and choose that file.`);
      return;
    }
    setFile(chosen ?? null);
    setNotCsv(null);
  };

  useImperativeHandle(props.ref, () => ({
    replace: (listName) => {
      if (pending) return;
      setText(listName);
      setFile(null);
      setNotCsv(null);
      setOutcome(null);
      form.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      fileInput.current?.click();
    },
    forget: (listName) => {
      const removed = listName.toLowerCase();
      const named = name.toLowerCase() === removed;
      if (named) {
        setText('');
        setFile(null);
        setNotCsv(null);
      }
      if (named || (outcome?.ok && outcome.name.toLowerCase() === removed)) setOutcome(null);
    },
  }));

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!file || !name || tooBig || otherSpelling || pending) return;
    setPending(true);
    setOutcome(null);
    // A file changed or moved since it was chosen can no longer be read: choosing it again reads it afresh.
    const csv = await file.text().catch(() => null);
    if (csv === null) {
      setOutcome({ ok: false, message: `${file.name} could not be read. Choose the file again.` });
      setFile(null);
      setPending(false);
      return;
    }
    try {
      const answer = await apiFetch<SanctionsImportResponse>('/api/v1/sanctions/import', {
        method: 'POST',
        body: JSON.stringify({ sourceList: name, csv }),
      });
      setOutcome({ ok: true, name, answer });
      setFile(null);
      props.onImported();
    } catch (e) {
      setOutcome({
        ok: false,
        message: e instanceof ApiError ? e.message : 'The import did not go through. Try again.',
      });
    } finally {
      setPending(false);
    }
  };

  const dragEnd = () => {
    dragDepth.current = 0;
    setDragging(false);
  };
  const onDrop = (event: DragEvent) => {
    event.preventDefault();
    dragEnd();
    if (!pending) choose(event.dataTransfer.files[0]);
  };

  return (
    <form ref={form} onSubmit={submit} className="surface-card p-4 sm:p-5" data-testid="list-import-form">
      <h2 className="font-semibold text-ink-950">Import a list</h2>
      <p className="mt-0.5 max-w-2xl text-[12.5px] leading-relaxed text-ink-500">
        One CSV per list. Importing under a name you already use replaces that list, so names taken off it
        stop matching.
      </p>

      <div className="mt-4 grid gap-3 sm:grid-cols-[minmax(0,18rem)_minmax(0,1fr)]">
        <label className="block">
          <span className="text-[12px] font-medium text-ink-700">List name</span>
          <input
            ref={nameInput}
            value={text}
            onChange={(e) => {
              setText(e.target.value);
              setOutcome(null);
            }}
            disabled={pending}
            maxLength={120}
            placeholder="For example UN Consolidated"
            aria-describedby={noteId}
            data-testid="list-name-input"
            className="mt-1 w-full rounded-lg border border-border bg-white px-3 py-2 text-[13px] text-ink-950 transition-colors placeholder:text-ink-500 hover:border-border-strong focus:border-brand disabled:bg-ink-50 disabled:text-ink-500"
          />
        </label>

        <div>
          <span className="text-[12px] font-medium text-ink-700" aria-hidden>
            CSV file
          </span>
          <div className="mt-1 flex items-stretch gap-1.5">
            <label
              htmlFor={inputId}
              onDragEnter={(e) => {
                e.preventDefault();
                dragDepth.current += 1;
                setDragging(true);
              }}
              onDragOver={(e) => e.preventDefault()}
              onDragLeave={() => {
                dragDepth.current = Math.max(0, dragDepth.current - 1);
                if (dragDepth.current === 0) setDragging(false);
              }}
              onDrop={onDrop}
              data-testid="list-file-zone"
              className={`flex min-w-0 flex-1 items-center gap-3 rounded-lg border border-dashed px-3 py-2 text-[13px] transition-colors has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-ring ${
                pending
                  ? 'cursor-default border-ink-200 bg-ink-50'
                  : dragging
                    ? 'cursor-copy border-brand bg-brand/5'
                    : fileProblem
                      ? 'cursor-pointer border-declined/60 bg-declined-soft/30 hover:bg-declined-soft/50'
                      : 'cursor-pointer border-ink-300 hover:border-ink-400 hover:bg-ink-50'
              }`}
            >
              <FileUp size={16} className="shrink-0 text-ink-500" aria-hidden />
              <span className="min-w-0 flex-1 truncate">
                {file ? (
                  <span className="text-ink-950">
                    {file.name} <span className="text-ink-500 tabular">· {sizeText(file.size)}</span>
                  </span>
                ) : (
                  <span className="text-ink-500">
                    {dragging ? 'Drop the CSV file here' : 'Choose a CSV file, or drop one here'}
                  </span>
                )}
              </span>
              <input
                id={inputId}
                ref={fileInput}
                type="file"
                accept=".csv,text/csv"
                disabled={pending}
                aria-describedby={noteId}
                onChange={(e) => {
                  choose(e.target.files?.[0]);
                  // Without this, choosing the same file again after fixing it fires no change.
                  e.target.value = '';
                }}
                data-testid="list-file-input"
                className="sr-only"
              />
            </label>
            {file && !pending && (
              <button
                type="button"
                onClick={() => {
                  choose(null);
                  fileInput.current?.focus();
                }}
                aria-label={`Clear the chosen file, ${file.name}`}
                data-testid="list-file-clear"
                className="btn-press grid w-9 shrink-0 place-items-center rounded-lg text-ink-500 transition-colors hover:bg-ink-100 hover:text-ink-800"
              >
                <X size={14} aria-hidden />
              </button>
            )}
          </div>
        </div>
      </div>

      {/* What the name or the file means for the import, said before anything is sent. */}
      <div id={noteId} className="mt-2 space-y-1 text-[12px] leading-relaxed">
        {fileProblem && (
          <p role="alert" className="flex items-start gap-1.5 text-declined" data-testid="list-file-problem">
            <AlertCircle size={13} className="mt-0.5 shrink-0" aria-hidden />
            {fileProblem}
          </p>
        )}
        {otherSpelling && (
          <p role="status" className="text-review" data-testid="list-name-other-spelling">
            There is already a list named {otherSpelling.name}, and a name counts whatever its capitals.{' '}
            <button
              type="button"
              onClick={() => {
                setText(otherSpelling.name);
                nameInput.current?.focus();
              }}
              data-testid="list-name-use-existing"
              className="rounded font-medium text-ink-900 underline decoration-ink-300 underline-offset-2 hover:decoration-ink-900"
            >
              Use {otherSpelling.name} to replace it
            </button>
            , or choose another name.
          </p>
        )}
        <p className="text-ink-500" aria-live="polite" data-testid="list-replaces-note">
          {existing
            ? `This replaces the ${plural(existing.people + existing.businesses, 'entry', 'entries')} in ${existing.name}.`
            : ''}
        </p>
      </div>

      <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-2">
        <button
          type="submit"
          disabled={!file || !name || tooBig || Boolean(otherSpelling) || pending}
          aria-busy={pending}
          data-testid="list-import-button"
          className="btn-press flex items-center gap-1.5 rounded-xl bg-ink-950 px-4 py-2 text-[13px] font-medium text-white transition-colors enabled:hover:bg-ink-800 disabled:cursor-default disabled:bg-ink-200 disabled:text-ink-500"
        >
          {pending && <Loader2 size={13} className="animate-spin" aria-hidden />}
          {pending ? (existing ? 'Replacing…' : 'Importing…') : existing ? 'Replace list' : 'Import list'}
        </button>
        {missing && (
          <p className="text-[12px] text-ink-500" data-testid="list-import-missing">
            {missing}
          </p>
        )}
      </div>

      {outcome && (
        <p
          role={outcome.ok ? 'status' : 'alert'}
          data-testid="list-import-result"
          className={`fade-in mt-3 flex items-start gap-2 rounded-lg px-3 py-2 text-[12.5px] leading-relaxed ${
            outcome.ok ? 'bg-approved-soft text-approved' : 'bg-declined-soft text-declined'
          }`}
        >
          {outcome.ok ? (
            <CheckCircle2 size={14} className="mt-0.5 shrink-0" aria-hidden />
          ) : (
            <AlertCircle size={14} className="mt-0.5 shrink-0" aria-hidden />
          )}
          <span>
            {outcome.ok
              ? `Imported ${plural(outcome.answer.imported, 'entry', 'entries')} into ${outcome.name}${
                  outcome.answer.replaced > 0 ? `, replacing ${outcome.answer.replaced.toLocaleString()}` : ''
                }.${skippedSentence(outcome.answer.skippedRows)}`
              : outcome.message}
          </span>
        </p>
      )}

      <p className="mt-4 border-t border-border pt-3 text-[12px] leading-relaxed text-ink-500">
        The first row names the columns. <code className="font-mono text-ink-700">id</code> and{' '}
        <code className="font-mono text-ink-700">name</code> are needed;{' '}
        <code className="font-mono text-ink-700">type</code> (individual or entity),{' '}
        <code className="font-mono text-ink-700">program</code>,{' '}
        <code className="font-mono text-ink-700">nationality</code> and{' '}
        <code className="font-mono text-ink-700">birth_year</code> are optional.{' '}
        <a
          href={`data:text/csv;charset=utf-8,${encodeURIComponent(TEMPLATE)}`}
          download="openkyc-list-template.csv"
          data-testid="list-template-link"
          className="rounded font-medium text-brand underline-offset-4 hover:underline"
        >
          Download a template
        </a>
      </p>
    </form>
  );
}
