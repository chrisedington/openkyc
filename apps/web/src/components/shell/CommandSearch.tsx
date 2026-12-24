import type { CaseListItem, CaseListPage } from '@openkyc/core';
import { AlertCircle, Building2, CornerDownLeft, Loader2, Search, UserRound } from 'lucide-react';
import { useEffect, useId, useMemo, useState, type KeyboardEvent } from 'react';
import { useNavigate } from 'react-router';
import { apiFetch } from '../../lib/api.ts';
import { useDebouncedValue } from '../../lib/use-debounced-value.ts';
import { Dialog } from '../Dialog.tsx';
import { CaseStateChip } from '../StatusChip.tsx';
import { NAV_ITEMS, type NavItem } from './nav.ts';

const MAX_CASES = 8;
const NO_CASES: CaseListItem[] = [];

type Found = { query: string; cases: CaseListItem[] } | { query: string; failed: true };
type Option = { key: string; to: string } & (
  { kind: 'case'; item: CaseListItem } | { kind: 'page'; page: NavItem }
);

/** Whether this is an Apple keyboard, where the shortcut is Command rather than Control. */
export const isApplePlatform = (): boolean => /Mac|iPhone|iPad/.test(navigator.platform);

/**
 * Search from anywhere: cases by name, reference or company number, and the console's own pages.
 * Arrow keys move, Enter opens, Escape closes. The last results stay on screen while the next load.
 */
export function CommandSearch({ onClose }: { onClose: () => void }) {
  const navigate = useNavigate();
  const [query, setQuery] = useState('');
  const asked = useDebouncedValue(query.trim(), 160);
  const [found, setFound] = useState<Found | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [activeKey, setActiveKey] = useState<string | null>(null);
  const listId = useId();

  useEffect(() => {
    let current = true;
    apiFetch<CaseListPage>(`/api/v1/cases?q=${encodeURIComponent(asked)}`).then(
      (page) => {
        if (current) setFound({ query: asked, cases: page.cases.slice(0, MAX_CASES) });
      },
      () => {
        if (current) setFound({ query: asked, failed: true });
      },
    );
    return () => {
      current = false;
    };
  }, [asked, attempt]);

  const typed = query.trim();
  const loading = found === null || found.query !== typed;
  const failed = found !== null && 'failed' in found;
  const cases = found && 'cases' in found ? found.cases : NO_CASES;
  const pages = useMemo(
    () => (typed ? NAV_ITEMS.filter((page) => page.label.toLowerCase().includes(typed.toLowerCase())) : []),
    [typed],
  );
  const options = useMemo<Option[]>(
    () => [
      ...cases.map((item): Option => ({
        kind: 'case',
        key: `case-${item.id}`,
        to: `/cases/${item.id}`,
        item,
      })),
      ...pages.map((page): Option => ({ kind: 'page', key: `page-${page.to}`, to: page.to, page })),
    ],
    [cases, pages],
  );
  const active = options.find((option) => option.key === activeKey) ?? options[0];
  const optionId = (key: string) => `${listId}-${key}`;

  useEffect(() => {
    if (active) document.getElementById(`${listId}-${active.key}`)?.scrollIntoView({ block: 'nearest' });
  }, [active, listId]);

  const open = (option: Option) => {
    onClose();
    void navigate(option.to);
  };

  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key === 'Enter') {
      // A result for an earlier query is not what the person asked to open.
      if (active && (active.kind === 'page' || !loading)) {
        event.preventDefault();
        open(active);
      }
      return;
    }
    const at = active ? options.indexOf(active) : -1;
    const to =
      event.key === 'ArrowDown'
        ? (at + 1) % options.length
        : event.key === 'ArrowUp'
          ? (at - 1 + options.length) % options.length
          : -1;
    if (to === -1 || options.length === 0) return;
    event.preventDefault();
    setActiveKey(options[to]?.key ?? null);
  };

  const row = (option: Option) => {
    const selected = option.key === active?.key;
    return (
      <div
        key={option.key}
        id={optionId(option.key)}
        role="option"
        aria-selected={selected}
        onMouseMove={() => setActiveKey(option.key)}
        onClick={() => open(option)}
        data-testid={
          option.kind === 'case'
            ? `search-result-${option.item.referenceCode}`
            : `search-page-${option.page.testId}`
        }
        className={`flex cursor-pointer items-center gap-3 rounded-lg px-3 py-2 ${selected ? 'bg-ink-100/80' : ''}`}
      >
        {option.kind === 'case' ? (
          <>
            <span className="flex size-7 shrink-0 items-center justify-center rounded-lg bg-white text-ink-600 shadow-[0_0_0_1px_var(--border)]">
              {option.item.subjectType === 'business' ? <Building2 size={14} /> : <UserRound size={14} />}
            </span>
            <span className="min-w-0 flex-1">
              <span className="block truncate font-medium text-ink-950">
                {option.item.subject.displayName}
              </span>
              <span className="block truncate font-mono text-[11.5px] text-ink-500">
                {option.item.referenceCode}
              </span>
            </span>
            <CaseStateChip state={option.item.state} />
          </>
        ) : (
          <>
            <span className="flex size-7 shrink-0 items-center justify-center rounded-lg bg-white text-ink-600 shadow-[0_0_0_1px_var(--border)]">
              <option.page.icon size={14} strokeWidth={1.75} />
            </span>
            <span className="flex-1 font-medium text-ink-950">{option.page.label}</span>
          </>
        )}
        {selected && <CornerDownLeft size={13} className="shrink-0 text-ink-500" aria-hidden />}
      </div>
    );
  };

  const group = (title: string, of: Option['kind']) => {
    const rows = options.filter((option) => option.kind === of);
    if (rows.length === 0) return null;
    return (
      <div role="group" aria-label={title}>
        <p className="px-3 pt-2 pb-1 font-mono text-[10px] tracking-wider text-ink-500 uppercase">{title}</p>
        {rows.map(row)}
      </div>
    );
  };

  return (
    <Dialog
      label="Search"
      testId="command-search-modal"
      onClose={onClose}
      className="dialog-in mx-auto mt-[12vh] mb-auto w-[calc(100%-2rem)] max-w-xl"
    >
      <div className="surface-float overflow-hidden">
        <div className="flex items-center gap-2.5 border-b border-border px-4 py-3">
          {loading ? (
            <Loader2 size={15} className="shrink-0 animate-spin text-ink-500" aria-hidden />
          ) : (
            <Search size={15} className="shrink-0 text-ink-500" aria-hidden />
          )}
          <input
            autoFocus
            type="text"
            role="combobox"
            aria-expanded
            aria-controls={listId}
            aria-activedescendant={active ? optionId(active.key) : undefined}
            aria-autocomplete="list"
            aria-label="Search cases and pages"
            autoComplete="off"
            spellCheck={false}
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setActiveKey(null);
            }}
            onKeyDown={onKeyDown}
            placeholder="Search by name, reference or company number"
            data-testid="command-search-input"
            className="w-full rounded-lg bg-transparent px-2 py-1.5 text-base text-ink-950 placeholder:text-ink-500 sm:text-[14px]"
          />
          <kbd className="hidden shrink-0 rounded border border-border px-1.5 py-0.5 font-mono text-[10px] text-ink-500 sm:block">
            esc
          </kbd>
        </div>

        <div
          id={listId}
          role="listbox"
          aria-label="Results"
          aria-busy={loading}
          className={`max-h-[min(24rem,60vh)] overflow-y-auto p-2 transition-opacity duration-150 ${
            loading && options.length > 0 ? 'opacity-60' : ''
          }`}
        >
          {group(typed ? 'Cases' : 'Recently changed', 'case')}
          {group('Go to', 'page')}
          {options.length === 0 &&
            (failed ? (
              <div className="px-3 py-8 text-center" role="alert" data-testid="command-search-error">
                <AlertCircle size={18} className="mx-auto text-declined" aria-hidden />
                <p className="mt-2 font-medium text-ink-900">Search did not load</p>
                <button
                  type="button"
                  onClick={() => {
                    setFound(null);
                    setAttempt((n) => n + 1);
                  }}
                  data-testid="command-search-retry"
                  className="btn-press mt-3 rounded-lg border border-border px-3 py-1.5 text-[12.5px] font-medium text-ink-800 hover:bg-ink-50"
                >
                  Try again
                </button>
              </div>
            ) : loading ? (
              <div className="space-y-1 p-1" aria-hidden data-testid="command-search-loading">
                {['w-40', 'w-52', 'w-36'].map((width) => (
                  <div key={width} className="flex items-center gap-3 px-2 py-2">
                    <span className="size-7 animate-pulse rounded-lg bg-ink-100" />
                    <span className={`h-3 animate-pulse rounded bg-ink-100 ${width}`} />
                  </div>
                ))}
              </div>
            ) : (
              <div className="px-3 py-8 text-center" data-testid="command-search-empty">
                <p className="font-medium text-ink-900">
                  {typed ? `Nothing matches “${typed}”` : 'No cases yet'}
                </p>
                <p className="mt-1 text-[12.5px] text-ink-500">
                  {typed
                    ? 'Search looks at names, case references and company numbers.'
                    : 'Cases show here once a verification has been started.'}
                </p>
              </div>
            ))}
        </div>

        <div className="hidden items-center gap-4 border-t border-border bg-ink-50/60 px-4 py-2 text-[11.5px] text-ink-500 sm:flex">
          <span>
            <kbd className="font-mono">↑</kbd> <kbd className="font-mono">↓</kbd> to move
          </span>
          <span>
            <kbd className="font-mono">↵</kbd> to open
          </span>
          <span role="status" className="ml-auto">
            {loading
              ? 'Searching…'
              : failed
                ? ''
                : `${options.length} ${options.length === 1 ? 'result' : 'results'}`}
          </span>
        </div>
      </div>
    </Dialog>
  );
}
