import type { CaseListItem } from '@openkyc/core';
import { FINAL_CASE_STATES } from '@openkyc/core/browser';
import { Building2, UserRound } from 'lucide-react';
import type { MouseEvent } from 'react';
import { Link, useNavigate } from 'react-router';
import { formatMoment, timeAgo } from '../../lib/time.ts';
import { CaseStateChip, RiskBadge, SubjectBadge } from '../StatusChip.tsx';
import { WaitingReasons } from './WaitingReasons.tsx';

export const QUEUE_COLUMNS = [
  { label: 'Subject', className: '' },
  { label: 'Why it waits', className: 'hidden lg:table-cell' },
  { label: 'Status', className: 'hidden sm:table-cell' },
  { label: 'Risk', className: 'hidden sm:table-cell' },
  { label: 'Policy', className: 'hidden xl:table-cell' },
  { label: 'Updated', className: 'hidden text-right md:table-cell' },
] as const;

/** One case in the queue. The whole row opens the case; its name is the link keyboards reach. */
export function CaseRow({ item }: { item: CaseListItem }) {
  const navigate = useNavigate();
  const href = `/cases/${item.id}`;
  const open = (e: MouseEvent) => {
    if ((e.target as HTMLElement).closest('a, button') || window.getSelection()?.toString()) return;
    if (e.metaKey || e.ctrlKey) window.open(href, '_blank', 'noopener');
    else void navigate(href);
  };

  return (
    <tr
      onClick={open}
      className="group cursor-pointer transition-colors focus-within:bg-ink-50 hover:bg-ink-50/70"
      data-testid={`case-row-${item.referenceCode}`}
    >
      <td className="px-4 py-3">
        <div className="flex items-start gap-2.5">
          <span
            className="mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-lg bg-ink-100 text-ink-600"
            aria-hidden
          >
            {item.subjectType === 'business' ? <Building2 size={15} /> : <UserRound size={15} />}
          </span>
          <div className="min-w-0">
            <div className="flex items-start gap-2">
              <Link
                to={href}
                data-queue-row
                title={item.subject.displayName}
                className="line-clamp-2 min-w-0 rounded font-medium break-words text-ink-950 outline-offset-2 group-hover:underline"
              >
                {item.subject.displayName}
              </Link>
              <SubjectBadge type={item.subjectType} />
            </div>
            <p className="mt-0.5 text-[11.5px] break-words text-ink-500">
              <span className="font-mono">{item.referenceCode}</span>
              {item.subject.registrationNumber ? ` · No. ${item.subject.registrationNumber}` : ''}
              {item.subject.jurisdiction ? ` · ${item.subject.jurisdiction}` : ''}
            </p>
            {/* Narrower screens drop columns, so what they held moves under the name. */}
            <div className="mt-1.5 flex flex-wrap items-center gap-1.5 lg:hidden">
              <span className="sm:hidden">
                <CaseStateChip state={item.state} />
              </span>
              {!FINAL_CASE_STATES.has(item.state) && <WaitingReasons item={item} />}
            </div>
          </div>
        </div>
      </td>
      <td className="hidden max-w-[340px] px-4 py-3 lg:table-cell">
        <WaitingReasons item={item} testId={`queue-reasons-${item.referenceCode}`} />
      </td>
      <td className="hidden px-4 py-3 align-top sm:table-cell lg:align-middle">
        <CaseStateChip state={item.state} />
      </td>
      <td className="hidden px-4 py-3 sm:table-cell">
        <RiskBadge level={item.riskLevel} score={item.riskScore} assessed={item.checkCount > 0} />
      </td>
      <td className="hidden px-4 py-3 font-mono text-[11.5px] whitespace-nowrap text-ink-500 xl:table-cell">
        <span className="inline-block max-w-[150px] truncate align-bottom" title={item.policySlug}>
          {item.policySlug}
        </span>{' '}
        v{item.policyVersion}
      </td>
      <td
        className="hidden px-4 py-3 text-right text-[12px] whitespace-nowrap text-ink-500 tabular md:table-cell"
        title={formatMoment(item.updatedAt)}
      >
        {timeAgo(item.updatedAt)}
      </td>
    </tr>
  );
}

export function SkeletonRows({ count = 6 }: { count?: number }) {
  return (
    <>
      {Array.from({ length: count }, (_, i) => `skeleton-${i}`).map((key) => (
        <tr key={key} aria-hidden>
          <td className="px-4 py-3.5">
            <div className="flex items-center gap-2.5">
              <span className="size-8 animate-pulse rounded-lg bg-ink-100" />
              <div className="space-y-1.5">
                <div className="h-3 w-36 animate-pulse rounded bg-ink-100" />
                <div className="h-2.5 w-24 animate-pulse rounded bg-ink-100/70" />
              </div>
            </div>
          </td>
          <td className="hidden px-4 lg:table-cell">
            <div className="h-4 w-40 animate-pulse rounded bg-ink-100/70" />
          </td>
          <td className="hidden px-4 sm:table-cell">
            <div className="h-5 w-24 animate-pulse rounded-full bg-ink-100" />
          </td>
          <td className="hidden px-4 sm:table-cell">
            <div className="h-4 w-16 animate-pulse rounded-full bg-ink-100/70" />
          </td>
          <td className="hidden px-4 xl:table-cell">
            <div className="h-3 w-24 animate-pulse rounded bg-ink-100/70" />
          </td>
          <td className="hidden px-4 md:table-cell">
            <div className="ml-auto h-3 w-14 animate-pulse rounded bg-ink-100/70" />
          </td>
        </tr>
      ))}
    </>
  );
}
