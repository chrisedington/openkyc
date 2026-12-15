import { and, count, eq, isNotNull, lt } from 'drizzle-orm';
import type { RetentionSummary } from '@openkyc/core';
import { cases, evidence, policies, type TenantTx } from '@openkyc/db';
import { newestOfEach } from './config-versions.ts';

const DAY = 86_400_000;

/** What a workspace holds about people now, and when it goes, for the Data retention page. */
export async function retentionSummary(tx: TenantTx, tenantId: string, now: Date): Promise<RetentionSummary> {
  const within = (days: number) => new Date(now.getTime() + days * DAY);
  const [files] = await tx
    .select({ n: count() })
    .from(evidence)
    .where(and(eq(evidence.tenantId, tenantId), isNotNull(evidence.storageKey)));
  const [filesDue] = await tx
    .select({ n: count() })
    .from(evidence)
    .where(
      and(eq(evidence.tenantId, tenantId), isNotNull(evidence.expiresAt), lt(evidence.expiresAt, within(7))),
    );
  const [closed] = await tx
    .select({ n: count() })
    .from(cases)
    .where(and(eq(cases.tenantId, tenantId), isNotNull(cases.dataRetainedUntil)));
  const [closedDue] = await tx
    .select({ n: count() })
    .from(cases)
    .where(
      and(
        eq(cases.tenantId, tenantId),
        isNotNull(cases.dataRetainedUntil),
        lt(cases.dataRetainedUntil, within(30)),
      ),
    );
  const pols = await newestOfEach(tx, policies, tenantId);
  return {
    policies: pols.map((p) => ({
      id: p.id,
      name: p.name,
      slug: p.slug,
      version: p.version,
      subjectType: p.subjectType,
      documentImagesDays: p.config.retention.documentImagesDays,
      extractedDataDays: p.config.retention.extractedDataDays,
    })),
    filesStored: files?.n ?? 0,
    filesDueThisWeek: filesDue?.n ?? 0,
    closedCasesHoldingData: closed?.n ?? 0,
    closedCasesDueThisMonth: closedDue?.n ?? 0,
  };
}
