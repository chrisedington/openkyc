import { useCallback, useEffect, useState } from 'react';
import { createBrowserRouter, Navigate, Route, RouterProvider, Routes, useLocation } from 'react-router';
import { AppShell, type MePayload } from './components/AppShell.tsx';
import { AccountChangedNotice } from './components/AccountChangedNotice.tsx';
import { WorkspaceChangedNotice } from './components/WorkspaceChangedNotice.tsx';
import { ApiError, apiFetch, onSessionChanged, showConsole, type SessionChange } from './lib/api.ts';
import { ApplicantFlowPage } from './pages/ApplicantFlowPage.tsx';
import { SetupPage } from './pages/AuthPages.tsx';
import { CaseDetailPage } from './pages/CaseDetailPage.tsx';
import { CasesPage } from './pages/CasesPage.tsx';
import { CreateWorkspacePage } from './pages/CreateWorkspacePage.tsx';
import { ProvidersPage } from './pages/ProvidersPage.tsx';
import { PoliciesPage } from './pages/PoliciesPage.tsx';
import { FlowsPage } from './pages/FlowsPage.tsx';
import { InvitePage, NoWorkspacePage } from './pages/InvitePage.tsx';
import { LoginPage } from './pages/LoginPage.tsx';
import { SettingsPage } from './pages/SettingsPage.tsx';
import { SubjectsDirectoryPage } from './pages/SubjectsDirectoryPage.tsx';
import { SWITCH_WORKSPACE_PATH, SwitchWorkspacePage } from './pages/SwitchWorkspacePage.tsx';
import { ListsPage } from './pages/ListsPage.tsx';
import { ScreeningPage } from './pages/ScreeningPage.tsx';
import { AgentsPage, AuditLogPage } from './pages/WorkspacePages.tsx';
import { RetentionPage } from './pages/RetentionPage.tsx';

const ROUTE_LABELS: Record<string, string> = {
  cases: 'Cases',
  people: 'People',
  businesses: 'Businesses',
  screening: 'Screening',
  policies: 'Policies',
  flows: 'Flows',
  agents: 'Agents',
  lists: 'Screening lists',
  providers: 'Providers',
  audit: 'Audit log',
  retention: 'Data retention',
  settings: 'Settings',
};

/**
 * True while no owner has claimed the server and no one may sign up: only the setup link helps then.
 * A cloud server takes sign-ups before its operator claims it.
 */
async function instanceNeedsSetup(): Promise<boolean> {
  const status = await apiFetch<{ claimed: boolean; signUpOpen?: boolean }>('/api/setup/status').catch(
    () => ({
      claimed: true,
      signUpOpen: false,
    }),
  );
  return !status.claimed && !status.signUpOpen;
}

function ProtectedApp() {
  const location = useLocation();
  const [me, setMe] = useState<MePayload | null>(null);
  const [checked, setChecked] = useState(false);
  const [needsSetup, setNeedsSetup] = useState(false);
  const [noWorkspace, setNoWorkspace] = useState(false);
  const [caseCrumbs, setCaseCrumbs] = useState<string[] | null>(null);
  const [sessionChange, setSessionChange] = useState<SessionChange | null>(null);
  // Once the browser belongs to someone else, nothing here may go on, whatever is refused next.
  useEffect(
    () => onSessionChanged((change) => setSessionChange((now) => (now === 'account' ? now : change))),
    [],
  );

  // Read again after a change in Settings. Only a session or a membership that has gone takes the
  // page away: a refusal because the browser changed hands is the notice's to handle, and a read
  // that fails for another reason leaves the page, and the change it confirms, as they are.
  const refreshMe = useCallback(async () => {
    try {
      setMe(await apiFetch<MePayload>('/api/security/me'));
    } catch (e: unknown) {
      if (!(e instanceof ApiError)) return;
      if (e.code === 'no_workspace') {
        setMe(null);
        setNoWorkspace(true);
      } else if (e.status === 401) {
        setMe(null);
        setNeedsSetup(await instanceNeedsSetup());
      }
    }
  }, []);

  useEffect(() => {
    let active = true;
    apiFetch<MePayload>('/api/security/me')
      .then((data) => {
        if (!active) return;
        // Every later request names this workspace and account, for as long as the console shows them.
        showConsole(
          data.tenant && data.user.id ? { workspace: data.tenant.id, account: data.user.id } : null,
        );
        setMe(data);
      })
      .catch(async (e: unknown) => {
        if (!active) return;
        setMe(null);
        if (e instanceof ApiError && e.code === 'no_workspace') {
          setNoWorkspace(true);
          return;
        }
        const needs = await instanceNeedsSetup();
        if (active) setNeedsSetup(needs);
      })
      .finally(() => {
        if (active) setChecked(true);
      });
    return () => {
      active = false;
      showConsole(null);
    };
  }, []);

  const seg = location.pathname.split('/').find(Boolean) ?? 'cases';
  const crumbs =
    location.pathname.startsWith('/cases/') && caseCrumbs ? caseCrumbs : [ROUTE_LABELS[seg] ?? 'Cases'];

  if (!checked) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-ink-50 text-[13px] text-ink-500">
        Loading workspace…
      </div>
    );
  }

  if (!me && noWorkspace) return <NoWorkspacePage />;
  if (!me) {
    return <Navigate to={needsSetup ? '/setup' : '/login'} replace />;
  }

  return (
    <AppShell me={me} crumbs={crumbs}>
      <Routes>
        <Route path="/" element={<Navigate to="/cases" replace />} />
        <Route path="/cases" element={<CasesPage me={me} />} />
        <Route path="/cases/:id" element={<CaseDetailPage me={me} onCrumbs={setCaseCrumbs} />} />
        <Route path="/people" element={<SubjectsDirectoryPage key="person" kind="person" me={me} />} />
        <Route
          path="/businesses"
          element={<SubjectsDirectoryPage key="business" kind="business" me={me} />}
        />
        <Route path="/screening" element={<ScreeningPage />} />
        <Route path="/policies" element={<PoliciesPage me={me} />} />
        <Route path="/flows" element={<FlowsPage me={me} />} />
        <Route path="/agents" element={<AgentsPage />} />
        <Route path="/providers" element={<ProvidersPage me={me} />} />
        <Route path="/lists" element={<ListsPage me={me} />} />
        <Route path="/audit" element={<AuditLogPage />} />
        <Route path="/retention" element={<RetentionPage me={me} />} />
        <Route path="/settings" element={<SettingsPage me={me} onRefreshMe={refreshMe} />} />
        <Route path="*" element={<Navigate to="/cases" replace />} />
      </Routes>
      {sessionChange === 'account' ? (
        <AccountChangedNotice />
      ) : (
        sessionChange === 'workspace' &&
        me.tenant && (
          <WorkspaceChangedNotice
            workspace={me.tenant}
            onContinued={() => {
              // Never clears the stop for someone else's sign-in, whatever answers first.
              setSessionChange((now) => (now === 'account' ? now : null));
              // Reading who is signed in checks the session stayed where the page is: a refusal brings
              // the notice back, and a read that fails for any other reason leaves the page as it is.
              void apiFetch<MePayload>('/api/security/me').then(setMe, () => undefined);
            }}
          />
        )
      )}
    </AppShell>
  );
}

function Root() {
  const [authKey, setAuthKey] = useState(0);
  return (
    <Routes>
      <Route path="/setup" element={<SetupPage onAuthenticated={() => setAuthKey((k) => k + 1)} />} />
      <Route path="/login" element={<LoginPage onAuthenticated={() => setAuthKey((k) => k + 1)} />} />
      <Route path="/verify/:token" element={<ApplicantFlowPage />} />
      <Route path="/invite/:id" element={<InvitePage />} />
      <Route path="/new-workspace" element={<CreateWorkspacePage />} />
      <Route path={SWITCH_WORKSPACE_PATH} element={<SwitchWorkspacePage />} />
      <Route path="/*" element={<ProtectedApp key={authKey} />} />
    </Routes>
  );
}

// A data router, so a page with unpublished edits can ask before someone leaves it (useBlocker).
// Its one route holds the console's routes as they are declared above.
const router = createBrowserRouter([{ path: '*', element: <Root /> }]);

export function App() {
  return <RouterProvider router={router} />;
}
