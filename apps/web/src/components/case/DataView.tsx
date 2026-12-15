/** "registrationNumber" and "registration_number" both read "Registration number". */
export const humanizeKey = (key: string) => {
  const words = key
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/[_-]+/g, ' ')
    .trim()
    .toLowerCase();
  return words.charAt(0).toUpperCase() + words.slice(1);
};

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

const MAX_ITEMS = 25;

/** Keys from each item's content, numbered where two items are the same. */
function keyedItems(items: unknown[]) {
  const seen = new Map<string, number>();
  return items.map((item) => {
    const base = JSON.stringify(item);
    const n = (seen.get(base) ?? 0) + 1;
    seen.set(base, n);
    return { key: `${base}#${n}`, item };
  });
}

function Scalar({ value }: { value: unknown }) {
  if (value === null || value === undefined || value === '') return <span className="text-ink-500">—</span>;
  if (typeof value === 'boolean') return <>{value ? 'Yes' : 'No'}</>;
  if (typeof value === 'string' && /^https?:\/\//.test(value)) {
    return (
      <a href={value} target="_blank" rel="noreferrer" className="break-all text-brand hover:underline">
        {value}
      </a>
    );
  }
  return <>{String(value)}</>;
}

/**
 * Any record a source returned (a registry filing, a list entry, a device report), laid out as
 * labelled fields rather than raw JSON. Nested records indent; long lists stop at 25 items.
 */
export function DataView({ value, depth = 0 }: { value: unknown; depth?: number }) {
  if (Array.isArray(value)) {
    if (value.length === 0) return <span className="text-ink-500">None</span>;
    if (value.every((v) => !isRecord(v) && !Array.isArray(v))) {
      return <span className="break-words">{value.map(String).join(', ')}</span>;
    }
    return (
      <div className="space-y-2">
        {keyedItems(value.slice(0, MAX_ITEMS)).map(({ key, item }) => (
          <div key={key} className="rounded-lg border border-border bg-white p-2.5">
            <DataView value={item} depth={depth + 1} />
          </div>
        ))}
        {value.length > MAX_ITEMS && (
          <p className="text-[12px] text-ink-500">and {value.length - MAX_ITEMS} more in the export</p>
        )}
      </div>
    );
  }
  if (isRecord(value)) {
    const entries = Object.entries(value);
    if (entries.length === 0) return <span className="text-ink-500">None</span>;
    if (depth > 3) {
      return (
        <code className="block font-mono text-[11px] break-all whitespace-pre-wrap text-ink-600">
          {JSON.stringify(value)}
        </code>
      );
    }
    return (
      <dl className="grid gap-x-4 gap-y-2 sm:grid-cols-[minmax(0,10rem)_minmax(0,1fr)]">
        {entries.map(([k, v]) => (
          <div key={k} className="contents">
            <dt className="text-[12px] text-ink-500">{humanizeKey(k)}</dt>
            <dd className="min-w-0 text-[12.5px] break-words text-ink-900">
              <DataView value={v} depth={depth + 1} />
            </dd>
          </div>
        ))}
      </dl>
    );
  }
  return <Scalar value={value} />;
}

/** What the applicant or the integration gave when the case was opened. */
export function ApplicationCard({ title, profile }: { title: string; profile: Record<string, unknown> }) {
  if (Object.keys(profile).length === 0) return null;
  return (
    <div className="surface-card p-5" data-testid="application-details">
      <p className="mb-3 font-medium text-ink-950">{title}</p>
      <DataView value={profile} />
    </div>
  );
}
