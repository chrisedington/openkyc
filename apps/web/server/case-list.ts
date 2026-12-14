import { and, desc, eq, gt, gte, ilike, inArray, or, sql, type SQL } from 'drizzle-orm';
import { z } from 'zod';
import {
  CASE_STATES,
  PUBLIC_CASE_STATUSES,
  publicCaseStatus,
  SUBJECT_TYPES,
  type PublicCaseStatus,
} from '@openkyc/core';
import { cases, subjects, type TenantTx } from '@openkyc/db';

/** The console's queues, as the sidebar links them. */
export const CASE_QUEUES = ['needs_review', 'assigned', 'waiting', 'alerts'] as const;

export const ListCasesQuery = z.object({
  queue: z.enum(CASE_QUEUES).optional(),
  state: z.enum(CASE_STATES).optional(),
  status: z.enum(PUBLIC_CASE_STATUSES).optional(),
  subjectType: z.enum(SUBJECT_TYPES).optional(),
  q: z.string().trim().max(120).optional(),
  externalRef: z.string().min(1).max(120).optional(),
  updatedSince: z.iso.datetime({ offset: true }).optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
  cursor: z.string().max(200).optional(),
});
export type ListCasesQuery = z.infer<typeof ListCasesQuery>;

// The cursor carries Postgres's own timestamp text: a JavaScript Date drops the microseconds,
// and comparing against a rounded time would skip or repeat rows.
const CursorSchema = z.tuple([z.string().max(40), z.string().max(80)]);

const encodeCursor = (updatedAt: string, id: string) =>
  Buffer.from(JSON.stringify([updatedAt, id])).toString('base64url');

function decodeCursor(cursor: string): [string, string] | null {
  try {
    const parsed = CursorSchema.safeParse(JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8')));
    return parsed.success && !Number.isNaN(Date.parse(parsed.data[0])) ? parsed.data : null;
  } catch {
    return null;
  }
}

const statesWith = (status: PublicCaseStatus) => CASE_STATES.filter((s) => publicCaseStatus(s) === status);

/** `%` and `_` in a search are letters, not wildcards. */
const containing = (term: string) => `%${term.replace(/[\\%_]/g, '\\$&')}%`;

function queueCondition(queue: (typeof CASE_QUEUES)[number], userId: string | null): SQL | undefined {
  switch (queue) {
    case 'needs_review':
      return inArray(cases.state, ['ready_for_review', 'awaiting_second_approval']);
    case 'assigned':
      // An API key has no person to assign to.
      return userId ? and(eq(cases.state, 'in_review'), eq(cases.claimedByUserId, userId)) : sql`false`;
    case 'waiting':
      return eq(cases.state, 'awaiting_applicant');
    case 'alerts':
      return or(gt(cases.monitoringAlertCount, 0), eq(cases.riskLevel, 'high'));
  }
}

/**
 * One page of a workspace's cases, newest change first. Filtering, ordering and paging happen in
 * the database, so a page costs the same however many cases the workspace holds.
 */
export async function listCases(
  tx: TenantTx,
  tenantId: string,
  userId: string | null,
  query: ListCasesQuery,
) {
  const after = query.cursor ? decodeCursor(query.cursor) : null;
  if (query.cursor && !after) return { ok: false as const };
  const search = query.q ? containing(query.q) : null;

  const rows = await tx
    .select({
      caseRow: cases,
      updatedAtText: sql<string>`to_char(${cases.updatedAt} at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`,
      subject: {
        id: subjects.id,
        displayName: subjects.displayName,
        jurisdiction: subjects.jurisdiction,
        registrationNumber: subjects.registrationNumber,
        kind: subjects.kind,
        externalRef: subjects.externalRef,
      },
    })
    .from(cases)
    .innerJoin(subjects, and(eq(cases.subjectId, subjects.id), eq(subjects.tenantId, tenantId)))
    .where(
      and(
        eq(cases.tenantId, tenantId),
        query.queue ? queueCondition(query.queue, userId) : undefined,
        query.state ? eq(cases.state, query.state) : undefined,
        query.status ? inArray(cases.state, statesWith(query.status)) : undefined,
        query.subjectType ? eq(cases.subjectType, query.subjectType) : undefined,
        query.externalRef ? eq(subjects.externalRef, query.externalRef) : undefined,
        query.updatedSince ? gte(cases.updatedAt, new Date(query.updatedSince)) : undefined,
        search
          ? or(
              ilike(cases.referenceCode, search),
              ilike(subjects.displayName, search),
              ilike(subjects.registrationNumber, search),
              ilike(subjects.jurisdiction, search),
            )
          : undefined,
        after ? sql`(${cases.updatedAt}, ${cases.id}) < (${after[0]}::timestamptz, ${after[1]})` : undefined,
      ),
    )
    .orderBy(desc(cases.updatedAt), desc(cases.id))
    .limit(query.limit + 1);

  const page = rows.slice(0, query.limit);
  const last = page.at(-1);
  return {
    ok: true as const,
    cases: page.map(({ caseRow, subject }) => ({
      id: caseRow.id,
      referenceCode: caseRow.referenceCode,
      externalRef: subject.externalRef,
      subjectType: caseRow.subjectType,
      status: publicCaseStatus(caseRow.state),
      state: caseRow.state,
      riskLevel: caseRow.riskLevel,
      riskScore: caseRow.riskScore,
      incomplete: caseRow.incomplete,
      policySlug: caseRow.policySnapshot.slug,
      policyVersion: caseRow.policySnapshot.version,
      claimedByUserId: caseRow.claimedByUserId,
      pendingOutcome: caseRow.pendingOutcome,
      monitoringEnabled: caseRow.monitoringEnabled,
      monitoringAlertCount: caseRow.monitoringAlertCount,
      tags: caseRow.tags,
      createdAt: caseRow.createdAt,
      updatedAt: caseRow.updatedAt,
      subject: {
        id: subject.id,
        displayName: subject.displayName,
        jurisdiction: subject.jurisdiction,
        registrationNumber: subject.registrationNumber,
        kind: subject.kind,
      },
    })),
    nextCursor: rows.length > query.limit && last ? encodeCursor(last.updatedAtText, last.caseRow.id) : null,
  };
}

export type CaseListPage = Extract<Awaited<ReturnType<typeof listCases>>, { ok: true }>;
