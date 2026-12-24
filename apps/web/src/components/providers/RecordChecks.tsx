import { AlertCircle, ChevronRight, Search } from 'lucide-react';
import { useMemo, useState } from 'react';
import {
  countryCode,
  isRecordProvider,
  RECORD_CATALOGUE,
  RECORD_SOURCE_KIND_LABELS,
  type RecordField,
  type RecordService,
} from '@openkyc/core/browser';
import { ApiError } from '../../lib/api.ts';
import { Switch } from '../Switch.tsx';
import { listSetting, READ_ONLY_NOTE_ID, type ProviderSave, type SavedProvider } from './types.ts';

const FIELD_WORDS: Partial<Record<RecordField, string>> = {
  first_name: 'name',
  last_name: 'name',
  full_name: 'name',
  date_of_birth: 'date of birth',
  gender: 'sex',
  nationality: 'nationality',
  address: 'address',
  phone: 'phone',
  email: 'email',
  national_id: 'ID number',
  personal_number: 'ID number',
  document_number: 'ID number',
  tax_number: 'tax number',
  passport_number: 'passport',
  passport_issue_country: 'passport',
  passport_expiration_date: 'passport',
};

/** What a check needs from a case, in a few words. */
const needs = (service: RecordService) =>
  [...new Set(service.required.map((f) => FIELD_WORDS[f] ?? f.replaceAll('_', ' ')))].join(', ');

const countryName = (alpha3: string): string => {
  const code = countryCode(alpha3);
  try {
    return (code && new Intl.DisplayNames(['en-GB'], { type: 'region' }).of(code)) || alpha3;
  } catch {
    return alpha3;
  }
};

/** A provider with no catalogue: one list for every render, so what is built from it is kept. */
const NO_CHECKS: readonly RecordService[] = [];

interface Country {
  code: string;
  name: string;
  services: RecordService[];
}

/**
 * The checks a record provider offers, by country, each with its own switch: each is billed by the
 * provider for every case it runs on, so only the ones turned on run. A change saves at once, and
 * sends the provider's whole settings, so it waits its turn with the rest of the provider's row.
 */
export function RecordChecks(props: {
  family: string;
  provider: string;
  saved?: SavedProvider;
  canManage: boolean;
  onSave: (body: ProviderSave) => Promise<void>;
  /** The row is saving something else, so no check can change until it is done. */
  held: boolean;
  /** Told while a check is being saved, so the row holds its switch and its form. */
  onBusy: (busy: boolean) => void;
}) {
  const catalogue = isRecordProvider(props.provider) ? RECORD_CATALOGUE[props.provider] : NO_CHECKS;
  const on = useMemo(() => new Set(listSetting(props.saved?.settings, 'services')), [props.saved]);
  // The order is set once, from the checks on when the panel opened, so a switch never moves its row.
  const [firstOn] = useState(() => new Set(on));
  const [query, setQuery] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  // Countries the person opened by hand, which stay open when a search is cleared.
  const [opened, setOpened] = useState<ReadonlySet<string>>(new Set());

  const countries = useMemo(() => {
    const byCode = new Map<string, Country>();
    for (const service of catalogue) {
      const country = byCode.get(service.country) ?? {
        code: service.country,
        name: countryName(service.country),
        services: [],
      };
      country.services.push(service);
      byCode.set(service.country, country);
    }
    return [...byCode.values()].toSorted((a, b) => a.name.localeCompare(b.name));
  }, [catalogue]);

  const needle = query.trim().toLowerCase();
  const shown = countries
    .map((country) => ({
      ...country,
      services: country.services.filter(
        (s) =>
          (props.canManage || on.has(s.id)) &&
          (!needle ||
            country.name.toLowerCase().includes(needle) ||
            s.name.toLowerCase().includes(needle) ||
            RECORD_SOURCE_KIND_LABELS[s.kind].toLowerCase().includes(needle)),
      ),
    }))
    .filter((country) => country.services.length > 0)
    // Countries with a check on come first, so what runs is seen without opening the list.
    .toSorted(
      (a, b) =>
        Number(b.services.some((s) => firstOn.has(s.id))) - Number(a.services.some((s) => firstOn.has(s.id))),
    );

  const toggle = async (id: string, next: boolean) => {
    if (props.held || busy !== null) return;
    const services = catalogue.map((s) => s.id).filter((s) => (s === id ? next : on.has(s)));
    setBusy(id);
    props.onBusy(true);
    setError(null);
    try {
      await props.onSave({
        family: props.family,
        provider: props.provider,
        enabled: props.saved?.enabled ?? false,
        settings: { ...props.saved?.settings, services },
      });
    } catch (e) {
      setError(
        e instanceof ApiError ? e.message : 'The change was not saved. Check the connection and try again.',
      );
    } finally {
      setBusy(null);
      props.onBusy(false);
    }
  };

  // While a search holds every match open, opening and closing says nothing about what to keep open.
  const remember = (code: string, open: boolean) => {
    if (needle !== '') return;
    setOpened((was) => {
      if (was.has(code) === open) return was;
      const next = new Set(was);
      if (open) next.add(code);
      else next.delete(code);
      return next;
    });
  };

  if (!props.canManage && on.size === 0) return null;

  return (
    <div className="mt-3.5 rounded-xl border border-border" data-testid={`record-checks-${props.provider}`}>
      <div className="flex flex-col gap-2 border-b border-border px-3.5 py-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h4 className="text-[13px] font-medium text-ink-950">
            Checks{' '}
            <span className="font-normal text-ink-500" data-testid={`record-checks-count-${props.provider}`}>
              · {on.size} on
            </span>
          </h4>
          <p className="text-[12px] text-ink-500">
            {props.canManage
              ? 'Each runs only for people from its country, and only in flows that include the records check. Each one that runs is billed.'
              : 'The checks this workspace runs.'}
          </p>
        </div>
        {props.canManage && countries.length > 1 && (
          <label className="relative block sm:w-56">
            <span className="sr-only">Find a country or check</span>
            <Search
              size={13}
              className="pointer-events-none absolute top-1/2 left-2.5 -translate-y-1/2 text-ink-500"
              aria-hidden
            />
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Find a country"
              data-testid={`record-checks-search-${props.provider}`}
              className="w-full rounded-lg border border-border bg-white py-1.5 pr-2.5 pl-7.5 text-[12.5px] text-ink-950 transition-colors placeholder:text-ink-500 hover:border-border-strong focus:border-brand focus:outline-none"
            />
          </label>
        )}
      </div>
      {error && (
        <p
          role="alert"
          className="flex items-start gap-1.5 px-3.5 pt-2.5 text-[12.5px] text-declined"
          data-testid={`record-checks-error-${props.provider}`}
        >
          <AlertCircle size={14} className="mt-0.5 shrink-0" aria-hidden />
          {error}
        </p>
      )}
      {shown.length === 0 ? (
        <p
          className="px-3.5 py-4 text-[12.5px] text-ink-500"
          data-testid={`record-checks-none-${props.provider}`}
        >
          No country or check matches “{query.trim()}”.
        </p>
      ) : (
        <ul
          className="max-h-[26rem] divide-y divide-border overflow-y-auto overscroll-contain"
          data-testid={`record-checks-list-${props.provider}`}
        >
          {shown.map((country) => {
            const count = country.services.filter((s) => on.has(s.id)).length;
            return (
              <li key={country.code}>
                <details
                  className="group"
                  open={
                    needle !== '' ||
                    countries.length === 1 ||
                    (!props.canManage && count > 0) ||
                    opened.has(country.code)
                  }
                  onToggle={(e) => remember(country.code, e.currentTarget.open)}
                >
                  <summary
                    className="flex cursor-pointer list-none items-center gap-2 px-3.5 py-2.5 text-[13px] text-ink-900 transition-colors hover:bg-ink-50 active:bg-ink-100 [&::-webkit-details-marker]:hidden"
                    data-testid={`record-country-${props.provider}-${country.code}`}
                  >
                    <ChevronRight
                      size={14}
                      className="shrink-0 text-ink-500 transition-transform duration-200 group-open:rotate-90"
                      aria-hidden
                    />
                    <span className="min-w-0 flex-1 truncate">{country.name}</span>
                    <span
                      className={`text-[11.5px] tabular-nums ${count > 0 ? 'font-medium text-brand' : 'text-ink-500'}`}
                    >
                      {count > 0
                        ? `${count} on`
                        : `${country.services.length} ${country.services.length === 1 ? 'check' : 'checks'}`}
                    </span>
                  </summary>
                  <ul className="pb-1.5">
                    {country.services.map((service) => (
                      <li
                        key={service.id}
                        className="flex items-center justify-between gap-3 py-2 pr-3.5 pl-9"
                      >
                        <div className="min-w-0">
                          <p className="text-[12.5px] font-medium text-ink-900">{service.name}</p>
                          <p className="text-[11.5px] text-ink-500">
                            {RECORD_SOURCE_KIND_LABELS[service.kind] === service.name
                              ? `Needs ${needs(service)}`
                              : `${RECORD_SOURCE_KIND_LABELS[service.kind]} · needs ${needs(service)}`}
                          </p>
                        </div>
                        <Switch
                          checked={on.has(service.id)}
                          onChange={(next) => void toggle(service.id, next)}
                          label={`${country.name}: ${service.name}`}
                          testId={`record-check-switch-${service.id}`}
                          disabled={!props.canManage}
                          busy={busy === service.id}
                          held={props.held || (busy !== null && busy !== service.id)}
                          describedBy={props.canManage ? undefined : READ_ONLY_NOTE_ID}
                        />
                      </li>
                    ))}
                  </ul>
                </details>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
