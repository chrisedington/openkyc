import { useId, useState, type FormEvent, type Ref } from 'react';
import { CheckCircle2, FileUp, Loader2 } from 'lucide-react';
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

const skippedSentence = (rows: number[]) => {
  if (rows.length === 0) return '';
  const shown = rows.slice(0, 5).join(', ');
  const more = rows.length > 5 ? ` and ${rows.length - 5} more` : '';
  return ` ${rows.length === 1 ? 'Row' : 'Rows'} ${shown}${more} had no id or no name and ${rows.length === 1 ? 'was' : 'were'} left out.`;
};

/** Imports a CSV under a name. A name already in use replaces that list, and the form says so first. */
export function ImportListForm(props: {
  lists: SanctionsListView[];
  name: string;
  onNameChange: (name: string) => void;
  fileRef: Ref<HTMLInputElement>;
  onImported: () => void;
}) {
  const [file, setFile] = useState<File | null>(null);
  const [pending, setPending] = useState(false);
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const [dragging, setDragging] = useState(false);
  const inputId = useId();
  const name = props.name.trim();
  const existing = props.lists.find((l) => l.name === name);
  const tooBig = file !== null && file.size > MAX_BYTES;

  const choose = (chosen: File | null | undefined) => {
    setFile(chosen ?? null);
    setOutcome(null);
  };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!file || !name || tooBig) return;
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

  return (
    <form onSubmit={submit} className="surface-card p-4 sm:p-5" data-testid="list-import-form">
      <h2 className="font-semibold text-ink-950">Import a list</h2>
      <p className="mt-0.5 text-[12.5px] text-ink-500">
        One CSV per list. Importing under a name you already use replaces that list, so names taken off it
        stop matching.
      </p>

      <div className="mt-4 grid gap-3 sm:grid-cols-[minmax(0,18rem)_minmax(0,1fr)]">
        <label className="block">
          <span className="text-[12px] font-medium text-ink-600">List name</span>
          <input
            value={props.name}
            onChange={(e) => {
              props.onNameChange(e.target.value);
              setOutcome(null);
            }}
            maxLength={120}
            placeholder="For example UN Consolidated"
            data-testid="list-name-input"
            className="mt-1 w-full rounded-lg border border-border bg-white px-3 py-2 text-[13px] text-ink-950 placeholder:text-ink-500"
          />
        </label>

        <label
          htmlFor={inputId}
          onDragOver={(e) => {
            e.preventDefault();
            setDragging(true);
          }}
          onDragLeave={() => setDragging(false)}
          onDrop={(e) => {
            e.preventDefault();
            setDragging(false);
            choose(e.dataTransfer.files[0]);
          }}
          className={`flex cursor-pointer items-center gap-3 self-end rounded-lg border border-dashed px-3 py-2 text-[13px] transition-colors ${
            dragging ? 'border-brand bg-brand/5' : 'border-ink-300 hover:border-ink-400 hover:bg-ink-50'
          }`}
        >
          <FileUp size={16} className="shrink-0 text-ink-500" />
          <span className="min-w-0 flex-1 truncate">
            {file ? (
              <span className="text-ink-950">
                {file.name} <span className="text-ink-500">· {(file.size / 1024).toFixed(0)} KB</span>
              </span>
            ) : (
              <span className="text-ink-500">Choose a CSV file, or drop one here</span>
            )}
          </span>
          <input
            id={inputId}
            ref={props.fileRef}
            type="file"
            accept=".csv,text/csv"
            onChange={(e) => {
              choose(e.target.files?.[0]);
              // Without this, choosing the same file again after fixing it fires no change.
              e.target.value = '';
            }}
            data-testid="list-file-input"
            className="sr-only"
          />
        </label>
      </div>

      <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-2">
        <button
          type="submit"
          disabled={!file || !name || tooBig || pending}
          data-testid="list-import-button"
          className="btn-press flex items-center gap-1.5 rounded-xl bg-ink-950 px-4 py-2 text-[13px] font-medium text-white hover:bg-ink-800 disabled:opacity-40"
        >
          {pending && <Loader2 size={13} className="animate-spin" />}
          {existing ? 'Replace list' : 'Import list'}
        </button>
        <p className="text-[12px] text-ink-500" aria-live="polite">
          {tooBig
            ? 'That file is over 5 MB. Split the list into parts and import each under its own name.'
            : existing
              ? `Replaces the ${plural(existing.people + existing.businesses, 'entry', 'entries')} in ${existing.name}.`
              : ''}
        </p>
      </div>

      {outcome && (
        <p
          role="status"
          data-testid="list-import-result"
          className={`fade-in mt-3 flex items-start gap-2 rounded-lg px-3 py-2 text-[12.5px] ${
            outcome.ok ? 'bg-approved-soft text-approved' : 'bg-declined-soft text-declined'
          }`}
        >
          {outcome.ok && <CheckCircle2 size={14} className="mt-0.5 shrink-0" />}
          <span>
            {outcome.ok
              ? `Imported ${plural(outcome.answer.imported, 'entry', 'entries')} into ${outcome.name}${
                  outcome.answer.replaced > 0 ? `, replacing ${outcome.answer.replaced}` : ''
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
          className="font-medium text-brand underline-offset-4 hover:underline"
        >
          Download a template
        </a>
      </p>
    </form>
  );
}
