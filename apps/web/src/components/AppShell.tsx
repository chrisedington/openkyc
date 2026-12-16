import {
  Building2,
  ChevronRight,
  ChevronsUpDown,
  FileClock,
  FolderOpen,
  ListChecks,
  LogOut,
  Menu,
  Plug,
  Plus,
  Route,
  ScrollText,
  Search,
  Settings,
  ShieldAlert,
  Sparkles,
  Timer,
  UserRound,
  X,
} from 'lucide-react';
import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { Link, useLocation, useNavigate } from 'react-router';
import { apiFetch, authClient } from '../lib/api.ts';
import { modalDialogOpen } from '../lib/dialog.ts';
import { useLiveRefresh } from '../lib/use-live-refresh.ts';
import { openWorkspace } from '../pages/SwitchWorkspacePage.tsx';
import { Logo } from './Logo.tsx';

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

export function AppShell({ me, crumbs, children }: { me: MePayload; crumbs: string[]; children: ReactNode }) {
  const location = useLocation();
  const navigate = useNavigate();
  const [queues, setQueues] = useState<QueueCounts>({
    needsReview: 0,
    assignedToMe: 0,
    waitingOnApplicant: 0,
    highRisk: 0,
    investigating: 0,
    totalCases: 0,
  });
  const [mobileOpen, setMobileOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [searchResults, setSearchResults] = useState<
    Array<{ id: string; referenceCode: string; state: string; subject: { displayName: string } }>
  >([]);
  const [wsOpen, setWsOpen] = useState(false);

  const routeKey = `${location.pathname}${location.search}`;

  const loadCounts = useCallback(() => {
    apiFetch<QueueCounts>('/api/v1/queues').then(setQueues, () => {});
  }, []);
  useEffect(() => {
    if (routeKey) loadCounts();
  }, [routeKey, loadCounts]);
  // The counts and the agents-working pill follow the work without a reload: a page left open shows
  // the pill go once the checks finish, and the case it left waiting in Needs review.
  useLiveRefresh(loadCounts, { busy: queues.investigating > 0 });

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (modalDialogOpen()) return;
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setSearchOpen((prev) => !prev);
      } else if (e.key === 'Escape') {
        setSearchOpen(false);
        setWsOpen(false);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  useEffect(() => {
    if (!searchOpen) return;
    let active = true;
    apiFetch<{
      cases: Array<{ id: string; referenceCode: string; state: string; subject: { displayName: string } }>;
    }>(`/api/v1/cases?q=${encodeURIComponent(searchQuery)}`)
      .then((res) => {
        if (active) setSearchResults(res.cases.slice(0, 8));
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [searchOpen, searchQuery]);

  const queueItems = [
    {
      label: 'Needs review',
      count: queues.needsReview,
      to: '/cases?queue=needs_review',
      tone: queues.needsReview > 0 ? 'text-review' : 'text-ink-500',
      testId: 'queue-needs-review',
    },
    {
      label: 'Assigned to me',
      count: queues.assignedToMe,
      to: '/cases?queue=assigned',
      tone: 'text-ink-500',
      testId: 'queue-assigned',
    },
    {
      label: 'Waiting on applicant',
      count: queues.waitingOnApplicant,
      to: '/cases?queue=waiting',
      tone: 'text-ink-500',
      testId: 'queue-waiting',
    },
    {
      label: 'High risk',
      count: queues.highRisk,
      to: '/cases?queue=high_risk',
      tone: queues.highRisk > 0 ? 'text-declined' : 'text-ink-500',
      testId: 'queue-alerts',
    },
  ];

  const navGroups = [
    {
      title: 'Verify',
      items: [
        { label: 'Cases', to: '/cases', icon: FolderOpen, testId: 'nav-cases' },
        { label: 'People', to: '/people', icon: UserRound, testId: 'nav-people' },
        { label: 'Businesses', to: '/businesses', icon: Building2, testId: 'nav-businesses' },
        { label: 'Screening', to: '/screening', icon: ListChecks, testId: 'nav-screening' },
      ],
    },
    {
      title: 'Configure',
      items: [
        { label: 'Policies', to: '/policies', icon: ScrollText, testId: 'nav-policies' },
        { label: 'Flows', to: '/flows', icon: Route, testId: 'nav-flows' },
        { label: 'Agents', to: '/agents', icon: Sparkles, testId: 'nav-agents' },
        { label: 'Screening lists', to: '/lists', icon: ShieldAlert, testId: 'nav-lists' },
        { label: 'Providers', to: '/providers', icon: Plug, testId: 'nav-providers' },
      ],
    },
    {
      title: 'Trust',
      items: [
        { label: 'Audit log', to: '/audit', icon: FileClock, testId: 'nav-audit' },
        { label: 'Data retention', to: '/retention', icon: Timer, testId: 'nav-retention' },
        { label: 'Settings', to: '/settings', icon: Settings, testId: 'nav-settings' },
      ],
    },
  ];

  const initials = (me.user.name || me.user.email || 'OK')
    .split(/\s+/)
    .map((p) => p[0])
    .join('')
    .slice(0, 2)
    .toUpperCase();

  const handleSignOut = async () => {
    await authClient.signOut();
    navigate('/login');
  };

  const handleSwitchWorkspace = (orgId: string) => {
    setWsOpen(false);
    if (orgId !== me.tenant?.id) openWorkspace(navigate, orgId);
    // Choosing the workspace on screen asks the server whether the session is still in it: when
    // another tab has moved it, the refusal opens the notice that offers to move it back.
    else void apiFetch('/api/security/me').catch(() => undefined);
  };

  const sidebarContent = (
    <nav className="flex h-full flex-col px-3 py-4 text-[13px] text-ink-700" aria-label="Main navigation">
      <p className="px-2 pb-2 font-mono text-[10px] tracking-wider text-ink-500 uppercase">Queues</p>
      <div className="space-y-0.5">
        {queueItems.map((q) => {
          const active = `${location.pathname}${location.search}` === q.to;
          return (
            <Link
              key={q.label}
              to={q.to}
              data-testid={q.testId}
              onClick={() => setMobileOpen(false)}
              className={`flex items-center justify-between rounded-lg px-2.5 py-1.5 transition-colors ${
                active ? 'bg-white font-medium text-ink-950 shadow-sm' : 'hover:bg-ink-100/70'
              }`}
            >
              <span>{q.label}</span>
              <span className={`tabular text-[12px] font-medium ${q.tone}`}>{q.count}</span>
            </Link>
          );
        })}
      </div>

      {navGroups.map((group) => (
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
                  onClick={() => setMobileOpen(false)}
                  className={`flex items-center gap-2.5 rounded-lg px-2.5 py-1.5 transition-colors ${
                    active ? 'bg-white font-medium text-ink-950 shadow-sm' : 'hover:bg-ink-100/70'
                  }`}
                >
                  <Icon size={15} strokeWidth={1.75} className={active ? 'text-brand' : 'text-ink-500'} />
                  {item.label}
                </Link>
              );
            })}
          </div>
        </div>
      ))}

      <div className="mt-auto border-t border-border pt-3">
        <div className="flex items-center justify-between px-2 py-1">
          <div className="min-w-0">
            <p className="truncate text-[12px] font-medium text-ink-900">{me.user.name || me.user.email}</p>
            <p className="truncate text-[11px] text-ink-500">{me.user.role}</p>
          </div>
          <button
            type="button"
            onClick={handleSignOut}
            data-testid="sign-out-button"
            title="Sign out"
            className="btn-press rounded-lg p-1.5 text-ink-500 hover:bg-ink-100 hover:text-ink-800"
          >
            <LogOut size={15} strokeWidth={1.75} />
          </button>
        </div>
      </div>
    </nav>
  );

  return (
    <div className="flex min-h-screen flex-col bg-white text-[13px] text-ink-700" data-testid="app-shell">
      <header className="sticky top-0 z-30 flex h-13 items-center gap-3 border-b border-border bg-white/95 px-4 backdrop-blur-sm">
        <button
          type="button"
          onClick={() => setMobileOpen((v) => !v)}
          data-testid="mobile-menu-toggle"
          className="rounded-lg p-1.5 text-ink-600 hover:bg-ink-100 md:hidden"
          aria-label="Toggle navigation"
        >
          {mobileOpen ? <X size={18} /> : <Menu size={18} />}
        </button>

        <Link to="/cases" className="flex items-center" data-testid="brand-home-link">
          <Logo className="h-[22px] w-auto" />
        </Link>

        <div className="relative ml-2">
          <button
            type="button"
            onClick={() => setWsOpen((v) => !v)}
            data-testid="workspace-switcher"
            className="btn-press flex items-center gap-2 rounded-lg px-2 py-1 font-medium text-ink-900 hover:bg-ink-50"
          >
            <span className="flex size-5 items-center justify-center rounded-md bg-ink-950 text-[10px] font-semibold text-white">
              {(me.tenant?.name ?? 'O')[0]?.toUpperCase()}
            </span>
            <span className="hidden sm:inline">{me.tenant?.name ?? 'Workspace'}</span>
            <ChevronsUpDown size={13} className="text-ink-500" />
          </button>

          {wsOpen && (
            <div
              className="surface-float absolute left-0 mt-1.5 w-56 p-1.5 z-40"
              data-testid="workspace-menu"
            >
              <p className="px-2 py-1 font-mono text-[10px] tracking-wider text-ink-500 uppercase">
                Workspaces
              </p>
              {me.workspaces.map((ws) => (
                <button
                  key={ws.id}
                  type="button"
                  onClick={() => handleSwitchWorkspace(ws.id)}
                  data-testid={`switch-ws-${ws.slug}`}
                  className={`flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-left text-[13px] ${
                    ws.id === me.tenant?.id ? 'bg-ink-50 font-medium text-ink-950' : 'hover:bg-ink-50'
                  }`}
                >
                  <span className="truncate">{ws.name}</span>
                  <span className="text-[11px] text-ink-500">{ws.role}</span>
                </button>
              ))}
              {me.canCreateWorkspace && (
                <>
                  <div className="my-1 h-px bg-border" />
                  <Link
                    to="/new-workspace"
                    onClick={() => setWsOpen(false)}
                    data-testid="new-workspace-link"
                    className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-[13px] text-ink-700 hover:bg-ink-50 hover:text-ink-950"
                  >
                    <Plus size={14} strokeWidth={1.75} className="text-ink-500" />
                    New workspace
                  </Link>
                </>
              )}
            </div>
          )}
        </div>

        <div className="hidden items-center gap-1.5 text-ink-500 lg:flex" aria-label="Breadcrumb">
          {crumbs.map((crumb, idx) => (
            <span key={crumb} className="flex items-center gap-1.5">
              <ChevronRight size={13} className="text-ink-500" />
              <span className={idx === crumbs.length - 1 ? 'font-medium text-ink-900' : ''}>{crumb}</span>
            </span>
          ))}
        </div>

        <div className="ml-auto flex items-center gap-2.5">
          {queues.investigating > 0 && (
            <Link
              to="/agents"
              data-testid="agents-working-pill"
              className="hidden items-center gap-1.5 rounded-full bg-agent-soft px-2.5 py-1 text-[12px] font-medium text-agent sm:flex"
            >
              <span className="relative flex size-1.5">
                <span className="absolute inline-flex size-full animate-ping rounded-full bg-agent opacity-60" />
                <span className="relative size-1.5 rounded-full bg-agent" />
              </span>
              <span className="tabular">{queues.investigating}</span> agent
              {queues.investigating === 1 ? '' : 's'} working
            </Link>
          )}

          <button
            type="button"
            onClick={() => setSearchOpen(true)}
            data-testid="command-search-button"
            className="btn-press flex items-center gap-2 rounded-lg border border-border bg-white px-2.5 py-1.5 text-ink-500 hover:border-border-strong hover:text-ink-700"
          >
            <Search size={13} strokeWidth={1.75} aria-hidden="true" />
            <span className="sr-only sm:not-sr-only">Search cases</span>
            <kbd
              aria-hidden="true"
              className="hidden rounded bg-ink-50 px-1.5 py-0.5 font-mono text-[10px] text-ink-500 sm:inline"
            >
              ⌘K
            </kbd>
          </button>

          <Link
            to="/settings"
            data-testid="user-avatar-link"
            title={me.user.email}
            className="flex size-7 items-center justify-center rounded-full bg-verdigris-100 text-[10px] font-semibold text-verdigris-800"
          >
            {initials}
          </Link>
        </div>
      </header>

      <div className="flex flex-1">
        <aside className="hidden w-[224px] shrink-0 border-r border-border bg-ink-50/60 md:block">
          {sidebarContent}
        </aside>

        {mobileOpen && (
          <div className="fixed inset-0 z-40 flex md:hidden">
            <div className="w-64 border-r border-border bg-ink-50 shadow-xl">{sidebarContent}</div>
            <button
              type="button"
              aria-label="Close menu"
              className="flex-1 bg-ink-950/25"
              onClick={() => setMobileOpen(false)}
            />
          </div>
        )}

        <main className="min-w-0 flex-1 overflow-x-clip bg-ink-50/35">{children}</main>
      </div>

      {searchOpen && (
        <div
          className="fixed inset-0 z-50 flex items-start justify-center bg-ink-950/30 p-4 pt-20 backdrop-blur-[2px]"
          onClick={() => setSearchOpen(false)}
          data-testid="command-search-modal"
        >
          <div className="surface-float w-full max-w-lg overflow-hidden" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center gap-2.5 border-b border-border px-4 py-3">
              <Search size={15} className="text-ink-500" />
              <input
                autoFocus
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search by case reference, person, company, or registration..."
                data-testid="command-search-input"
                className="w-full bg-transparent text-[14px] text-ink-950 outline-none placeholder:text-ink-500"
              />
            </div>
            <div className="max-h-72 overflow-y-auto p-2">
              {searchResults.length === 0 ? (
                <p className="px-3 py-6 text-center text-[13px] text-ink-500">No matching cases.</p>
              ) : (
                searchResults.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    data-testid={`search-result-${item.referenceCode}`}
                    onClick={() => {
                      setSearchOpen(false);
                      navigate(`/cases/${item.id}`);
                    }}
                    className="flex w-full items-center justify-between rounded-lg px-3 py-2 text-left hover:bg-ink-50"
                  >
                    <div>
                      <span className="font-mono text-[12px] text-brand">{item.referenceCode}</span>
                      <span className="ml-2.5 font-medium text-ink-900">{item.subject.displayName}</span>
                    </div>
                    <span className="text-[11px] text-ink-500">{item.state.replace(/_/g, ' ')}</span>
                  </button>
                ))
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
