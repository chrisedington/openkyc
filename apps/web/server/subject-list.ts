import { and, desc, eq, notInArray, sql } from 'drizzle-orm';
import { FINAL_CASE_STATES, type SubjectListItem, type SubjectType } from '@openkyc/core';
import { cases, subjects, type TenantTx } from '@openkyc/db';

/** The workspace's people or businesses, newest first, each with how many of its cases are open. */
export async function listSubjects(
  tx: TenantTx,
  tenantId: string,
  kind: SubjectType | undefined,
): Promise<SubjectListItem[]> {
  const counts = tx
    .select({
      subjectId: cases.subjectId,
      caseCount: sql<number>`count(*)::int`.as('case_count'),
      openCaseCount:
        sql<number>`(count(*) filter (where ${notInArray(cases.state, [...FINAL_CASE_STATES])}))::int`.as(
          'open_case_count',
        ),
    })
    .from(cases)
    .where(eq(cases.tenantId, tenantId))
    .groupBy(cases.subjectId)
    .as('counts');

  const rows = await tx
    .select({
      subject: subjects,
      caseCount: sql<number>`coalesce(${counts.caseCount}, 0)`,
      openCaseCount: sql<number>`coalesce(${counts.openCaseCount}, 0)`,
    })
    .from(subjects)
    .leftJoin(counts, eq(counts.subjectId, subjects.id))
    .where(and(eq(subjects.tenantId, tenantId), kind ? eq(subjects.kind, kind) : undefined))
    .orderBy(desc(subjects.createdAt));

  return rows.map(({ subject: s, caseCount, openCaseCount }) => ({
    id: s.id,
    kind: s.kind === 'business' ? 'business' : 'person',
    displayName: s.displayName,
    jurisdiction: s.jurisdiction,
    registrationNumber: s.registrationNumber,
    lei: s.lei,
    caseCount,
    openCaseCount,
    erasedAt: s.erasedAt?.toISOString() ?? null,
    createdAt: s.createdAt.toISOString(),
  }));
}
