import { Building2, Plus, Search, UserRound } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { NewCaseModal } from '../components/NewCaseModal.tsx';
import { CaseStateChip, RiskBadge, SubjectBadge } from '../components/StatusChip.tsx';
import { apiFetch } from '../lib/api.ts';

interface CaseListItem {
  id: string;
  referenceCode: string;
  subjectType: 'person' | 'business';
  state: string;
  riskLevel: string;
  riskScore: number;
  policySlug: string;
  policyVersion: number;
  updatedAt: string;
  subject: {
    id: string;
    displayName: string;
    jurisdiction: string | null;
    registrationNumber: string | null;
  };
}

export function CasesPage() {
  const [params] = useSearchParams();
  const queue = params.get('queue') ?? '';
  const [cases, setCases] = useState<CaseListItem[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [query, setQuery] = useState(params.get('q') ?? '');
  const [typeFilter, setTypeFilter] = useState<'' | 'person' | 'business'>('');
  const [modalOpen, setModalOpen] = useState(false);

  const fetchCases = useCallback(
    async (cursor?: string) => {
      const qs = new URLSearchParams();
      if (queue) qs.set('queue', queue);
      if (typeFilter) qs.set('subjectType', typeFilter);
      if (query.trim()) qs.set('q', query.trim());
      if (cursor) qs.set('cursor', cursor);
      return apiFetch<{ cases: CaseListItem[]; nextCursor: string | null }>(`/api/v1/cases?${qs.toString()}`);
    },
    [queue, typeFilter, query],
  );

  const loadCases = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetchCases();
      setCases(res.cases);
      setNextCursor(res.nextCursor);
    } finally {
      setLoading(false);
    }
  }, [fetchCases]);

  const loadMore = async () => {
    if (!nextCursor) return;
    setLoadingMore(true);
    try {
      const res = await fetchCases(nextCursor);
      setCases((prev) => [...prev, ...res.cases]);
      setNextCursor(res.nextCursor);
    } finally {
      setLoadingMore(false);
    }
  };

  useEffect(() => {
    let active = true;
    fetchCases()
      .then((res) => {
        if (!active) return;
        setCases(res.cases);
        setNextCursor(res.nextCursor);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [fetchCases]);

  const titleByQueue: Record<string, string> = {
    needs_review: 'Needs review',
    assigned: 'Assigned to me',
    waiting: 'Waiting on applicant',
    alerts: 'Monitoring alerts',
  };

  return (
    <div className="p-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="heading-balance text-[20px] font-semibold tracking-tight text-ink-950">
            {titleByQueue[queue] ?? 'Verification cases'}
          </h1>
          <p className="mt-0.5 text-[13px] text-ink-500">
            Every case records its pinned policy version, cited evidence, and immutable human decision.
          </p>
        </div>
        <button
          type="button"
          onClick={() => setModalOpen(true)}
          data-testid="new-case-button"
          className="btn-press flex items-center gap-1.5 rounded-xl bg-ink-950 px-4 py-2 text-[13px] font-medium text-white hover:bg-ink-800"
        >
          <Plus size={15} strokeWidth={2} /> New verification
        </button>
      </div>

      <div className="mt-5 flex flex-wrap items-center gap-2.5">
        <div className="relative flex-1 min-w-[220px] max-w-sm">
          <Search
            size={14}
            className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-ink-400"
          />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Filter by name, reference, or company no."
            data-testid="cases-search-input"
            className="w-full rounded-xl border border-border bg-white py-2 pr-3 pl-9 text-[13px] text-ink-950 placeholder:text-ink-400"
          />
        </div>
        <div className="flex rounded-xl border border-border bg-white p-0.5 text-[12.5px]">
          {(['', 'person', 'business'] as const).map((t) => (
            <button
              key={t || 'all'}
              type="button"
              data-testid={`filter-type-${t || 'all'}`}
              onClick={() => setTypeFilter(t)}
              className={`rounded-lg px-3 py-1 font-medium transition-colors ${
                typeFilter === t ? 'bg-ink-950 text-white' : 'text-ink-600 hover:text-ink-950'
              }`}
            >
              {t === '' ? 'All' : t === 'person' ? 'KYC' : 'KYB'}
            </button>
          ))}
        </div>
      </div>

      <div className="surface-card mt-5 overflow-hidden" data-testid="cases-table">
        {loading ? (
          <div className="p-10 text-center text-ink-400">Loading cases…</div>
        ) : cases.length === 0 ? (
          <div className="p-12 text-center">
            <p className="font-medium text-ink-900">No verification cases in this queue</p>
            <p className="mt-1 text-[13px] text-ink-500">
              Create a new KYC or KYB verification to generate a hosted applicant link.
            </p>
            <button
              type="button"
              onClick={() => setModalOpen(true)}
              data-testid="empty-new-case-button"
              className="btn-press mt-4 inline-flex items-center gap-1.5 rounded-xl bg-ink-950 px-4 py-2 text-[13px] font-medium text-white"
            >
              <Plus size={14} /> Open first case
            </button>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-[13px]">
              <thead>
                <tr className="border-b border-border bg-ink-50/60 font-mono text-[10.5px] tracking-wider text-ink-400 uppercase">
                  <th className="px-4 py-2.5 font-medium">Subject</th>
                  <th className="px-4 py-2.5 font-medium">Reference</th>
                  <th className="px-4 py-2.5 font-medium">Status</th>
                  <th className="px-4 py-2.5 font-medium">Risk</th>
                  <th className="px-4 py-2.5 font-medium">Policy</th>
                  <th className="px-4 py-2.5 text-right font-medium">Updated</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {cases.map((item) => (
                  <tr
                    key={item.id}
                    className="transition-colors hover:bg-ink-50/70"
                    data-testid={`case-row-${item.referenceCode}`}
                  >
                    <td className="px-4 py-3">
                      <Link to={`/cases/${item.id}`} className="flex items-center gap-2.5">
                        <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-ink-100 text-ink-600">
                          {item.subjectType === 'business' ? (
                            <Building2 size={15} />
                          ) : (
                            <UserRound size={15} />
                          )}
                        </span>
                        <div>
                          <div className="flex items-center gap-2">
                            <span className="font-medium text-ink-950">{item.subject.displayName}</span>
                            <SubjectBadge type={item.subjectType} />
                          </div>
                          <p className="text-[11.5px] text-ink-400">
                            {item.subject.registrationNumber
                              ? `No. ${item.subject.registrationNumber} · `
                              : ''}
                            {item.subject.jurisdiction ?? 'Jurisdiction pending'}
                          </p>
                        </div>
                      </Link>
                    </td>
                    <td className="px-4 py-3 font-mono text-[12px] text-brand">
                      <Link to={`/cases/${item.id}`}>{item.referenceCode}</Link>
                    </td>
                    <td className="px-4 py-3">
                      <CaseStateChip state={item.state} />
                    </td>
                    <td className="px-4 py-3">
                      <RiskBadge level={item.riskLevel} score={item.riskScore} />
                    </td>
                    <td className="px-4 py-3 font-mono text-[11.5px] text-ink-500">
                      {item.policySlug} v{item.policyVersion}
                    </td>
                    <td className="px-4 py-3 text-right font-mono text-[11.5px] text-ink-400 tabular">
                      {new Date(item.updatedAt).toLocaleDateString()}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            {nextCursor && (
              <div className="border-t border-border p-3 text-center">
                <button
                  type="button"
                  onClick={loadMore}
                  disabled={loadingMore}
                  data-testid="cases-load-more"
                  className="btn-press rounded-xl px-4 py-2 text-[13px] font-medium text-ink-700 transition-colors hover:bg-ink-50 disabled:opacity-60"
                >
                  {loadingMore ? 'Loading…' : 'Show more cases'}
                </button>
              </div>
            )}
          </div>
        )}
      </div>

      {modalOpen && <NewCaseModal onClose={() => setModalOpen(false)} onCreated={loadCases} />}
    </div>
  );
}
