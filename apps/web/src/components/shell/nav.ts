import {
  Building2,
  FileClock,
  FolderOpen,
  ListChecks,
  Plug,
  Route,
  ScrollText,
  Settings,
  ShieldAlert,
  Sparkles,
  Timer,
  UserRound,
  type LucideIcon,
} from 'lucide-react';

export interface NavItem {
  label: string;
  to: string;
  icon: LucideIcon;
  testId: string;
}

/** The console's pages, grouped as the sidebar shows them. The search offers the same list. */
export const NAV_GROUPS: ReadonlyArray<{ title: string; items: readonly NavItem[] }> = [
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

export const NAV_ITEMS: readonly NavItem[] = NAV_GROUPS.flatMap((group) => group.items);
