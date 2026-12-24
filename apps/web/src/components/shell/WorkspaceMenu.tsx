import { roleLabel } from '@openkyc/core/browser';
import { Check, ChevronsUpDown, Plus } from 'lucide-react';
import { useCallback, useEffect, useId, useRef, useState, type KeyboardEvent } from 'react';
import { Link } from 'react-router';
import { useDismiss } from '../../lib/use-dismiss.ts';
import type { MePayload } from '../AppShell.tsx';

/** The workspace on screen, and a menu of the others this person belongs to. */
export function WorkspaceMenu({
  me,
  onSwitch,
}: {
  me: MePayload;
  onSwitch: (organizationId: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const wrap = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const menuId = useId();

  const close = useCallback((how: 'outside' | 'escape' | 'chosen') => {
    setOpen(false);
    // Escape and a choice hand the keyboard back to the button; a press elsewhere has its own target.
    if (how !== 'outside') trigger.current?.focus();
  }, []);
  useDismiss(open, wrap, close);

  // Opening puts the keyboard on the workspace being shown, so the arrows start from there.
  useEffect(() => {
    if (!open) return;
    const items = menu.current?.querySelectorAll<HTMLElement>('[role^="menuitem"]');
    (menu.current?.querySelector<HTMLElement>('[aria-checked="true"]') ?? items?.[0])?.focus();
  }, [open]);

  const onMenuKey = (event: KeyboardEvent) => {
    const items = [...(menu.current?.querySelectorAll<HTMLElement>('[role^="menuitem"]') ?? [])];
    const at = items.findIndex((item) => item === document.activeElement);
    const to =
      event.key === 'ArrowDown'
        ? (at + 1) % items.length
        : event.key === 'ArrowUp'
          ? (at - 1 + items.length) % items.length
          : event.key === 'Home'
            ? 0
            : event.key === 'End'
              ? items.length - 1
              : -1;
    if (to === -1) {
      // Tab leaves the menu, so it closes rather than staying open behind the person.
      if (event.key === 'Tab') setOpen(false);
      return;
    }
    event.preventDefault();
    items[to]?.focus();
  };

  const name = me.tenant?.name ?? 'Workspace';
  return (
    <div ref={wrap} className="relative ml-2 min-w-0">
      <button
        ref={trigger}
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        data-testid="workspace-switcher"
        className={`btn-press flex max-w-full items-center gap-2 rounded-lg px-2 py-1 font-medium text-ink-900 transition-colors hover:bg-ink-100/70 ${
          open ? 'bg-ink-100/70' : ''
        }`}
      >
        <span
          aria-hidden
          className="flex size-5 shrink-0 items-center justify-center rounded-md bg-ink-950 text-[10px] font-semibold text-white"
        >
          {name[0]?.toUpperCase()}
        </span>
        {/* On a phone only the initial shows; the name is still what the button is called. */}
        <span className="sr-only">Workspace: </span>
        <span className="sr-only sm:not-sr-only sm:inline-block sm:max-w-[180px] sm:truncate">{name}</span>
        <ChevronsUpDown size={13} className="shrink-0 text-ink-500" aria-hidden />
      </button>

      {open && (
        <div
          ref={menu}
          id={menuId}
          role="menu"
          aria-label="Workspaces"
          onKeyDown={onMenuKey}
          data-testid="workspace-menu"
          className="surface-float pop-in absolute left-0 z-40 mt-1.5 max-h-[min(24rem,calc(100dvh-5rem))] w-64 origin-top-left overflow-y-auto p-1.5"
        >
          <p className="px-2 py-1 font-mono text-[10px] tracking-wider text-ink-500 uppercase">Workspaces</p>
          {me.workspaces.map((ws) => {
            const current = ws.id === me.tenant?.id;
            return (
              <button
                key={ws.id}
                type="button"
                role="menuitemradio"
                aria-checked={current}
                onClick={() => {
                  close('chosen');
                  onSwitch(ws.id);
                }}
                data-testid={`switch-ws-${ws.slug}`}
                className={`flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-[13px] transition-colors hover:bg-ink-50 focus-visible:bg-ink-50 ${
                  current ? 'font-medium text-ink-950' : 'text-ink-700'
                }`}
              >
                <span className="min-w-0 flex-1">
                  <span className="block truncate">{ws.name}</span>
                  <span className="block text-[11px] font-normal text-ink-500">{roleLabel(ws.role)}</span>
                </span>
                {current && <Check size={14} strokeWidth={2} className="shrink-0 text-brand" aria-hidden />}
              </button>
            );
          })}
          {me.canCreateWorkspace && (
            <>
              <div className="my-1 h-px bg-border" />
              <Link
                to="/new-workspace"
                role="menuitem"
                onClick={() => setOpen(false)}
                data-testid="new-workspace-link"
                className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-[13px] text-ink-700 transition-colors hover:bg-ink-50 hover:text-ink-950 focus-visible:bg-ink-50"
              >
                <Plus size={14} strokeWidth={1.75} className="text-ink-500" aria-hidden />
                New workspace
              </Link>
            </>
          )}
        </div>
      )}
    </div>
  );
}
