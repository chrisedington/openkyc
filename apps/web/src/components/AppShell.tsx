import { roleLabel } from '@openkyc/core/browser';
import { ChevronRight, LogOut, Menu, Search, X } from 'lucide-react';
import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { Link, useLocation, useNavigate } from 'react-router';
import { apiFetch, signOut as endSession } from '../lib/api.ts';
import { modalDialogOpen } from '../lib/dialog.ts';
import { useLiveRefresh } from '../lib/use-live-refresh.ts';
import { openWorkspace } from '../pages/SwitchWorkspacePage.tsx';
import { Dialog } from './Dialog.tsx';
import { Logo } from './Logo.tsx';
import { CommandSearch, isApplePlatform } from './shell/CommandSearch.tsx';
import { NAV_GROUPS } from './shell/nav.ts';
import { WorkspaceMenu } from './shell/WorkspaceMenu.tsx';

export interface MePayload {
  user: { id?: string; email?: string; name?: string; role: string };
  tenant: { id: string; name: string; slug: string; brandColor: string; plan: string } | null;
  workspaces: Array<{ id: string; name: string; slug: string; role: string }>;
  security: {
    twoFactorEnabled: boolean;
    passkeys: Array<{ id: string; name: string; deviceType: string; backedUp: boolean; createdAt: string }>;
    methods: Array<{ id: string; providerId: string }>;
    stepUpActive: boolean;
  };
  deploymentMode: 'self_hosted' | 'cloud';
  /** Cloud mode with sign-up open: this person may create another workspace. */
  canCreateWorkspace?: boolean;
}

/** Whether the signed-in person has a password, rather than signing in only by code or passkey. */
export function hasPassword(me: MePayload): boolean {
  return me.security.methods.some((m) => m.providerId === 'credential');
}

export interface QueueCounts {
  needsReview: number;
  assignedToMe: number;
  waitingOnApplicant: number;
  highRisk: number;
  investigating: number;
  totalCases: number;
}

const BASE_TITLE = 'OpenKYC';

/** The initials an avatar shows: a name's first and last words, or the start of an email. */
function initialsOf(me: MePayload): string {
  const words = (me.user.name || me.user.email || 'OK').trim().split(/\s+/);
  const first = words[0] ?? '';
  const letters = words.length > 1 ? `${first[0] ?? ''}${words.at(-1)?.[0] ?? ''}` : first.slice(0, 2);
  return letters.toUpperCase();
}

export function AppShell({ me, crumbs, children }: { me: MePayload; crumbs: string[]; children: ReactNode }) {
  const location = useLocation();
  const navigate = useNavigate();
  const [queues, setQueues] = useState<QueueCounts | null>(null);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [signOut, setSignOut] = useState<'idle' | 'busy' | 'failed'>('idle');

  const routeKey = `${location.pathname}${location.search}`;

  const loadCounts = useCallback(() => {
    apiFetch<QueueCounts>('/api/v1/queues').then(setQueues, () => {});
  }, []);
  useEffect(() => {
    if (routeKey) loadCounts();
  }, [routeKey, loadCounts]);
  // The counts and the agents-working pill follow the work without a reload: a page left open shows
  // the pill go once the checks finish, and the case it left waiting in Needs review.
  const investigating = queues?.investigating ?? 0;
  useLiveRefresh(loadCounts, { busy: investigating > 0 });

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        // Another dialog has the keyboard; the search itself closes on the same keys.
        if (modalDialogOpen() && !searchOpen) return;
        e.preventDefault();
        setSearchOpen((prev) => !prev);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [searchOpen]);

  // The drawer is the phone's navigation: once the sidebar shows, it has nothing left to do.
  useEffect(() => {
    if (!mobileOpen) return;
    const wide = window.matchMedia('(min-width: 768px)');
    const close = () => {
      if (wide.matches) setMobileOpen(false);
    };
    wide.addEventListener('change', close);
    return () => wide.removeEventListener('change', close);
  }, [mobileOpen]);

  // The tab says where it is, so several open cases can be told apart.
  const workspaceName = me.tenant?.name;
  const titleParts = crumbs.toReversed().join(' · ');
  useEffect(() => {
    document.title = [titleParts, workspaceName, BASE_TITLE].filter(Boolean).join(' · ');
    return () => {
      document.title = BASE_TITLE;
    };
  }, [titleParts, workspaceName]);

  const queueItems = [
    {
      label: 'Needs review',
      count: queues?.needsReview,
      to: '/cases?queue=needs_review',
      tone: queues?.needsReview ? 'bg-review-soft text-review' : 'text-ink-500',
      testId: 'queue-needs-review',
    },
    {
      label: 'Assigned to me',
      count: queues?.assignedToMe,
      to: '/cases?queue=assigned',
      tone: 'text-ink-500',
      testId: 'queue-assigned',
    },
    {
      label: 'Waiting on applicant',
      count: queues?.waitingOnApplicant,
      to: '/cases?queue=waiting',
      tone: 'text-ink-500',
      testId: 'queue-waiting',
    },
    {
      label: 'High risk',
      count: queues?.highRisk,
      to: '/cases?queue=high_risk',
      tone: queues?.highRisk ? 'bg-declined-soft text-declined' : 'text-ink-500',
      testId: 'queue-alerts',
    },
  ];

  const handleSignOut = async () => {
    setSignOut('busy');
    // A full load, so nothing the last person's console held stays in memory for the next. A failed
    // sign-out is said: a sign-in page would bounce someone still signed in straight back here.
    if (await endSession()) window.location.assign('/login');
    else setSignOut('failed');
  };

  const handleSwitchWorkspace = (orgId: string) => {
    if (orgId !== me.tenant?.id) openWorkspace(navigate, orgId);
    // Choosing the workspace on screen asks the server whether the session is still in it: when
    // another tab has moved it, the refusal opens the notice that offers to move it back.
    else void apiFetch('/api/security/me').catch(() => undefined);
  };

  const itemClass = (active: boolean) =>
    `flex items-center rounded-lg px-2.5 py-1.5 transition-colors duration-150 ${
      active
        ? 'bg-white font-medium text-ink-950 shadow-[0_1px_2px_rgb(11_21_23/0.06),0_0_0_1px_rgb(11_21_23/0.05)]'
        : 'hover:bg-ink-100/70 hover:text-ink-950'
    }`;

  const sidebarContent = (
    <nav className="flex h-full flex-col px-3 py-4 text-[13px] text-ink-700" aria-label="Main navigation">
      <p className="px-2 pb-2 font-mono text-[10px] tracking-wider text-ink-500 uppercase">Queues</p>
      <div className="space-y-0.5">
        {queueItems.map((q) => {
          const active = routeKey === q.to;
          return (
            <Link
              key={q.label}
              to={q.to}
              data-testid={q.testId}
              aria-current={active ? 'page' : undefined}
              onClick={() => setMobileOpen(false)}
              className={`${itemClass(active)} justify-between`}
            >
              <span>{q.label}</span>
              {q.count === undefined ? (
                <span className="h-3 w-4 animate-pulse rounded bg-ink-200/70" aria-hidden />
              ) : (
                <span
                  className={`tabular min-w-5 rounded-full px-1.5 text-center text-[11.5px] font-medium ${q.tone}`}
                >
                  {q.count}
                </span>
              )}
            </Link>
          );
        })}
      </div>

      {NAV_GROUPS.map((group) => (
        <div key={group.title} className="pt-5">
          <p className="px-2 pb-2 font-mono text-[10px] tracking-wider text-ink-500 uppercase">
            {group.title}
          </p>
          <div className="space-y-0.5">
            {group.items.map((item) => {
              const Icon = item.icon;
              const active =
                location.pathname === item.to ||
                (item.to === '/cases' && location.pathname.startsWith('/cases') && !location.search);
              return (
                <Link
                  key={item.to}
                  to={item.to}
                  data-testid={item.testId}
                  aria-current={active ? 'page' : undefined}
                  onClick={() => setMobileOpen(false)}
                  className={`${itemClass(active)} gap-2.5`}
                >
                  <Icon
                    size={15}
                    strokeWidth={1.75}
                    className={`transition-colors ${active ? 'text-brand' : 'text-ink-500'}`}
                    aria-hidden
                  />
                  {item.label}
                </Link>
              );
            })}
          </div>
        </div>
      ))}

      <div className="mt-auto pt-5">
        <div className="flex items-center gap-2.5 border-t border-border px-2 pt-3">
          <span
            aria-hidden
            className="flex size-7 shrink-0 items-center justify-center rounded-full bg-verdigris-100 text-[10px] font-semibold text-verdigris-800"
          >
            {initialsOf(me)}
          </span>
          <div className="min-w-0 flex-1">
            <p className="truncate text-[12px] font-medium text-ink-900" data-testid="sidebar-user-name">
              {me.user.name || me.user.email}
            </p>
            <p className="truncate text-[11px] text-ink-500" data-testid="sidebar-user-role">
              {roleLabel(me.user.role)}
            </p>
          </div>
          <button
            type="button"
            onClick={handleSignOut}
            disabled={signOut === 'busy'}
            aria-busy={signOut === 'busy'}
            data-testid="sign-out-button"
            aria-label="Sign out"
            title="Sign out"
            className="btn-press rounded-lg p-1.5 text-ink-500 hover:bg-ink-100 hover:text-ink-800 disabled:opacity-50"
          >
            <LogOut size={15} strokeWidth={1.75} aria-hidden />
          </button>
        </div>
        {signOut === 'failed' && (
          <p role="alert" data-testid="sign-out-error" className="px-2 pt-2 text-[11.5px] text-declined">
            You are still signed in: the server did not answer. Try again.
          </p>
        )}
      </div>
    </nav>
  );

  const section = `/${location.pathname.split('/').find(Boolean) ?? 'cases'}`;
  return (
    <div className="flex min-h-screen flex-col bg-white text-[13px] text-ink-700" data-testid="app-shell">
      <a
        href="#main"
        data-testid="skip-to-content"
        className="sr-only focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-50 focus:rounded-lg focus:bg-ink-950 focus:px-3 focus:py-2 focus:text-white"
      >
        Skip to content
      </a>
      <header className="sticky top-0 z-30 flex h-13 items-center gap-3 border-b border-border bg-white/90 px-4 backdrop-blur-md">
        <button
          type="button"
          onClick={() => setMobileOpen(true)}
          data-testid="mobile-menu-toggle"
          className="btn-press -ml-1 rounded-lg p-1.5 text-ink-600 hover:bg-ink-100 md:hidden"
          aria-label="Open navigation"
          aria-haspopup="dialog"
        >
          <Menu size={18} aria-hidden />
        </button>

        <Link to="/cases" className="flex shrink-0 items-center rounded-md" data-testid="brand-home-link">
          <Logo className="h-[22px] w-auto" />
        </Link>

        <WorkspaceMenu me={me} onSwitch={handleSwitchWorkspace} />

        <nav className="hidden min-w-0 items-center gap-1.5 text-ink-500 lg:flex" aria-label="Breadcrumb">
          {crumbs.map((crumb, idx) => {
            const last = idx === crumbs.length - 1;
            return (
              <span key={`${idx}-${crumb}`} className="flex min-w-0 items-center gap-1.5">
                <ChevronRight size={13} className="shrink-0 text-ink-500" aria-hidden />
                {last ? (
                  <span className="truncate font-medium text-ink-900" aria-current="page">
                    {crumb}
                  </span>
                ) : (
                  <Link
                    to={section}
                    data-testid={`crumb-${idx}`}
                    className="rounded transition-colors hover:text-ink-950"
                  >
                    {crumb}
                  </Link>
                )}
              </span>
            );
          })}
        </nav>

        <div className="ml-auto flex shrink-0 items-center gap-2.5">
          {investigating > 0 && (
            <Link
              to="/agents"
              data-testid="agents-working-pill"
              className="hidden items-center gap-1.5 rounded-full bg-agent-soft px-2.5 py-1 text-[12px] font-medium text-agent transition-colors hover:bg-agent/15 sm:flex"
            >
              <span className="relative flex size-1.5">
                <span className="absolute inline-flex size-full animate-ping rounded-full bg-agent opacity-60" />
                <span className="relative size-1.5 rounded-full bg-agent" />
              </span>
              <span className="tabular">{investigating}</span> agent
              {investigating === 1 ? '' : 's'} working
            </Link>
          )}

          <button
            type="button"
            onClick={() => setSearchOpen(true)}
            data-testid="command-search-button"
            aria-haspopup="dialog"
            aria-keyshortcuts={isApplePlatform() ? 'Meta+K' : 'Control+K'}
            className="btn-press flex items-center gap-2 rounded-lg border border-border bg-white px-2.5 py-1.5 text-ink-500 hover:border-border-strong hover:text-ink-700 sm:min-w-44"
          >
            <Search size={13} strokeWidth={1.75} aria-hidden="true" />
            <span className="sr-only sm:not-sr-only sm:flex-1 sm:text-left">Search</span>
            <kbd
              aria-hidden="true"
              className="hidden rounded bg-ink-50 px-1.5 py-0.5 font-mono text-[10px] text-ink-500 sm:inline"
            >
              {isApplePlatform() ? '⌘K' : 'Ctrl K'}
            </kbd>
          </button>

          <Link
            to="/settings"
            data-testid="user-avatar-link"
            title={me.user.email}
            // The name a control is called by has to hold what it shows: here, the initials.
            aria-label={`Account settings for ${me.user.name || me.user.email}, ${initialsOf(me)}`}
            className="flex size-7 items-center justify-center rounded-full bg-verdigris-100 text-[10px] font-semibold text-verdigris-800 transition-shadow hover:shadow-[0_0_0_3px_var(--verdigris-50)]"
          >
            {initialsOf(me)}
          </Link>
        </div>
      </header>

      <div className="flex flex-1">
        <aside className="sticky top-13 hidden h-[calc(100dvh-3.25rem)] w-[224px] shrink-0 self-start overflow-y-auto border-r border-border bg-ink-50/60 md:block">
          {sidebarContent}
        </aside>

        {mobileOpen && (
          <Dialog
            label="Navigation"
            testId="mobile-nav"
            onClose={() => setMobileOpen(false)}
            className="drawer-in m-0 h-dvh max-h-none w-72 max-w-[85vw] md:hidden"
          >
            <div className="flex h-full flex-col overflow-y-auto border-r border-border bg-ink-50">
              <div className="flex h-13 shrink-0 items-center justify-between border-b border-border px-4">
                <Logo className="h-[22px] w-auto" />
                <button
                  type="button"
                  onClick={() => setMobileOpen(false)}
                  aria-label="Close navigation"
                  data-testid="mobile-nav-close"
                  className="btn-press -mr-1 rounded-lg p-1.5 text-ink-600 hover:bg-ink-100"
                >
                  <X size={18} aria-hidden />
                </button>
              </div>
              <div className="min-h-0 flex-1">{sidebarContent}</div>
            </div>
          </Dialog>
        )}

        <main id="main" tabIndex={-1} className="min-w-0 flex-1 overflow-x-clip bg-ink-50/35 outline-none">
          {children}
        </main>
      </div>

      {searchOpen && <CommandSearch onClose={() => setSearchOpen(false)} />}
    </div>
  );
}
