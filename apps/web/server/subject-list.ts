import { and, desc, eq, ilike, inArray, notInArray, or, sql } from 'drizzle-orm';
import type { z } from 'zod';
import {
  FINAL_CASE_STATES,
  type ListSubjectsQuerySchema,
  type SubjectListItem,
  type SubjectListPage,
} from '@openkyc/core';
import { cases, subjects, type TenantTx } from '@openkyc/db';
import { after, containing, decodeCursor, encodeCursor, timestampText } from './keyset.ts';

export type ListSubjectsQuery = z.infer<typeof ListSubjectsQuerySchema>;

/** How many cases each subject has, and how many are still open. Only for the subjects asked about. */
async function caseCountsOf(tx: TenantTx, tenantId: string, subjectIds: string[]) {
  if (subjectIds.length === 0) return new Map<string, { caseCount: number; openCaseCount: number }>();
  const rows = await tx
    .select({
      subjectId: cases.subjectId,
      caseCount: sql<number>`count(*)::int`,
      openCaseCount: sql<number>`(count(*) filter (where ${cases.externalSource} is null and ${notInArray(cases.state, [...FINAL_CASE_STATES])}))::int`,
    })
    .from(cases)
    .where(and(eq(cases.tenantId, tenantId), inArray(cases.subjectId, subjectIds)))
    .groupBy(cases.subjectId);
  return new Map(rows.map((r) => [r.subjectId, r]));
}

/**
 * One page of the workspace's people or businesses, newest first. Search, order and paging happen
 * in the database, and cases are counted only for the page, so a page costs the same however many
 * subjects the workspace holds.
 */
export async function listSubjects(
  tx: TenantTx,
  tenantId: string,
  query: ListSubjectsQuery,
): Promise<({ ok: true } & SubjectListPage) | { ok: false }> {
  const position = query.cursor ? decodeCursor(query.cursor) : null;
  if (query.cursor && !position) return { ok: false };
  const search = query.q ? containing(query.q) : null;

  const rows = await tx
    .select({ subject: subjects, createdAtText: timestampText(subjects.createdAt) })
    .from(subjects)
    .where(
      and(
        eq(subjects.tenantId, tenantId),
        query.kind ? eq(subjects.kind, query.kind) : undefined,
        search
          ? or(
              ilike(subjects.displayName, search),
              ilike(subjects.registrationNumber, search),
              ilike(subjects.lei, search),
              ilike(subjects.jurisdiction, search),
              ilike(subjects.externalRef, search),
            )
          : undefined,
        position ? after(subjects.createdAt, subjects.id, position) : undefined,
      ),
    )
    .orderBy(desc(subjects.createdAt), desc(subjects.id))
    .limit(query.limit + 1);

  const page = rows.slice(0, query.limit);
  const counts = await caseCountsOf(
    tx,
    tenantId,
    page.map((r) => r.subject.id),
  );
  const last = page.at(-1);
  return {
    ok: true,
    subjects: page.map(({ subject: s }): SubjectListItem => ({
      id: s.id,
      kind: s.kind === 'business' ? 'business' : 'person',
      displayName: s.displayName,
      jurisdiction: s.jurisdiction,
      registrationNumber: s.registrationNumber,
      lei: s.lei,
      caseCount: counts.get(s.id)?.caseCount ?? 0,
      openCaseCount: counts.get(s.id)?.openCaseCount ?? 0,
      erasedAt: s.erasedAt?.toISOString() ?? null,
      createdAt: s.createdAt.toISOString(),
    })),
    nextCursor: rows.length > query.limit && last ? encodeCursor(last.createdAtText, last.subject.id) : null,
  };
}
