import { BadgeCheck, Building2, CheckCircle2, Network, UserRound } from 'lucide-react';
import { labelFromKey } from '@openkyc/core/browser';
import { plural } from '../../lib/text.ts';
import { EmptyState } from '../States.tsx';
import { StatusChip } from '../StatusChip.tsx';
import { Citations } from './Citations.tsx';
import type { OwnershipNodeRow } from './types.ts';

function renderNodeTree(
  node: OwnershipNodeRow,
  childrenMap: Map<string | null, OwnershipNodeRow[]>,
  depth: number,
) {
  const children = childrenMap.get(node.id) ?? [];
  return (
    <div key={node.id} className={depth > 0 ? 'mt-3 ml-3 border-l border-border pl-3 sm:ml-6 sm:pl-5' : ''}>
      <div
        data-testid={`ownership-node-${node.id}`}
        className={`max-w-md rounded-xl border bg-white p-3.5 shadow-sm ${
          node.isUbo ? 'border-brand/40' : 'border-border'
        }`}
      >
        <div className="flex items-start gap-2">
          {node.kind === 'person' ? (
            <UserRound
              size={15}
              strokeWidth={1.75}
              className={`mt-0.5 shrink-0 ${node.isUbo ? 'text-brand' : 'text-ink-500'}`}
              aria-label="Person"
            />
          ) : (
            <Building2
              size={15}
              strokeWidth={1.75}
              className="mt-0.5 shrink-0 text-ink-500"
              aria-label="Company"
            />
          )}
          <span className="min-w-0 font-medium break-words text-ink-950">{node.name}</span>
          {node.ownershipPercent !== null && (
            <span className="ml-auto shrink-0 font-semibold text-ink-950 tabular">
              {node.ownershipPercent}%
            </span>
          )}
        </div>
        <p className="mt-1 text-[12px] text-ink-500">
          {node.kind === 'company'
            ? `${node.jurisdiction ?? 'Entity'}${node.registrationNumber ? ` · ${node.registrationNumber}` : ''}${depth > 0 ? ' · holding company looked through' : ' · applicant'}`
            : `${node.jurisdiction ?? 'Natural person'}`}
        </p>
        <div className="mt-2 flex flex-wrap items-center gap-1.5">
          {node.isUbo && (
            <StatusChip tone="brand" size="xs" icon={<BadgeCheck size={11} />}>
              Beneficial owner
            </StatusChip>
          )}
          {node.screened && (
            <StatusChip tone="approved" size="xs" icon={<CheckCircle2 size={11} />}>
              Screened
            </StatusChip>
          )}
          {node.controlRoles
            .filter((r) => r !== 'ubo')
            .map((role) => (
              <StatusChip key={role} tone="neutral" size="xs">
                {labelFromKey(role)}
              </StatusChip>
            ))}
          <span className="ml-auto">
            <Citations
              ids={[node.sourceEvidenceId]}
              testIdPrefix={`ownership-source-${node.id}`}
              label="Source"
            />
          </span>
        </div>
      </div>
      {children.map((child) => renderNodeTree(child, childrenMap, depth + 1))}
    </div>
  );
}

export function OwnershipTreePanel({
  nodes,
  thresholdPercent,
}: {
  nodes: OwnershipNodeRow[];
  thresholdPercent: number;
}) {
  if (nodes.length === 0) {
    return (
      <div className="surface-card">
        <EmptyState icon={Network} title="No ownership structure recorded" testId="ownership-empty">
          When the checks trace who owns the business, through any holding companies down to the people who
          own {thresholdPercent}% or more, the tree is drawn here.
        </EmptyState>
      </div>
    );
  }

  const childrenMap = new Map<string | null, OwnershipNodeRow[]>();
  for (const node of nodes) {
    const bucket = childrenMap.get(node.parentId) ?? [];
    bucket.push(node);
    childrenMap.set(node.parentId, bucket);
  }
  const roots = childrenMap.get(null) ?? [];
  const ubos = nodes.filter((n) => n.isUbo);

  return (
    <div className="surface-card p-4 sm:p-6" data-testid="ownership-tree-panel">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border pb-4">
        <div>
          <h3 className="text-[15px] font-semibold text-ink-950">Who owns the business</h3>
          <p className="mt-0.5 text-[12.5px] text-ink-500">
            Traced through holding companies to the people who own {thresholdPercent}% or more.
          </p>
        </div>
        <span className="rounded-full bg-brand-soft px-3 py-1 text-[12px] font-medium text-brand tabular">
          {ubos.length === 0
            ? 'No beneficial owner found'
            : plural(ubos.length, 'beneficial owner', 'beneficial owners')}
        </span>
      </div>
      <div className="mt-5 space-y-4">{roots.map((root) => renderNodeTree(root, childrenMap, 0))}</div>
    </div>
  );
}
