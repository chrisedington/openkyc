import { and, count, desc, eq, gte, ilike, inArray, ne, notInArray, or, sql, type SQL } from 'drizzle-orm';
import { z } from 'zod';
import {
  type CASE_QUEUES,
  CASE_STATES,
  type CaseListItem,
  type CaseListPage,
  FINAL_CASE_STATES,
  isCheckReasonCode,
  type ListCasesQuerySchema,
  OPEN_SCREENING_STATUSES,
  publicCaseStatus,
  type PublicCaseStatus,
  sortReasonCodes,
} from '@openkyc/core';
import { cases, checks, screeningMatches, subjects, type TenantTx } from '@openkyc/db';
import { after, containing, decodeCursor, encodeCursor, timestampText } from './keyset.ts';

export type ListCasesQuery = z.infer<typeof ListCasesQuerySchema>;

const statesWith = (status: PublicCaseStatus) => CASE_STATES.filter((s) => publicCaseStatus(s) === status);

type CaseQueue = (typeof CASE_QUEUES)[number];

/** Which cases a queue holds. Its list and its count both use this, so they cannot disagree. */
function queueCondition(queue: CaseQueue, userId: string | null): SQL {
  return sql`(${cases.externalSource} is null and ${queueState(queue, userId)})`;
}

function queueState(queue: CaseQueue, userId: string | null): SQL {
  switch (queue) {
    case 'needs_review':
      // A reviewer cannot confirm an outcome they proposed, so their own proposals do not wait on them.
      return sql`(${eq(cases.state, 'ready_for_review')} or (${eq(cases.state, 'awaiting_second_approval')} and ${
        userId ? sql`${cases.firstReviewerUserId} is distinct from ${userId}` : sql`true`
      }))`;
    case 'assigned':
      // An API key has no person to assign to.
      return userId
        ? sql`(${eq(cases.state, 'in_review')} and ${eq(cases.claimedByUserId, userId)})`
        : sql`false`;
    case 'waiting':
      return eq(cases.state, 'awaiting_applicant');
    case 'high_risk':
      // Open cases only: a decided one needs no one, and would keep the count up for good.
      return sql`(${eq(cases.riskLevel, 'high')} and ${notInArray(cases.state, [...FINAL_CASE_STATES])})`;
  }
}

const countWhere = (condition: SQL) => sql<number>`count(*) filter (where ${condition})`.mapWith(Number);

/** How many cases each queue holds for this person, counted in the database in one pass. */
export async function countQueues(tx: TenantTx, tenantId: string, userId: string | null) {
  const [row] = await tx
    .select({
      needsReview: countWhere(queueCondition('needs_review', userId)),
      assignedToMe: countWhere(queueCondition('assigned', userId)),
      waitingOnApplicant: countWhere(queueCondition('waiting', userId)),
      highRisk: countWhere(queueCondition('high_risk', userId)),
      investigating: countWhere(eq(cases.state, 'investigating')),
      totalCases: count(),
    })
    .from(cases)
    .where(eq(cases.tenantId, tenantId));
  return (
    row ?? {
      needsReview: 0,
      assignedToMe: 0,
      waitingOnApplicant: 0,
      highRisk: 0,
      investigating: 0,
      totalCases: 0,
    }
  );
}

type CaseFindings = Pick<
  CaseListItem,
  'checkCount' | 'reasonCodes' | 'openMatchCount' | 'confirmedMatchCount'
>;

const OPEN_MATCH = [...OPEN_SCREENING_STATUSES];

/**
 * What the checks on each listed case found, for a reviewer to see why it waits before opening
 * it. Three queries over the page's cases, not three per case.
 */
async function findingsOf(
  tx: TenantTx,
  tenantId: string,
  caseIds: string[],
): Promise<Map<string, CaseFindings>> {
  const found = new Map<string, CaseFindings>(
    caseIds.map((id) => [id, { checkCount: 0, reasonCodes: [], openMatchCount: 0, confirmedMatchCount: 0 }]),
  );
  if (caseIds.length === 0) return found;
  const ofPage = (table: typeof checks | typeof screeningMatches) =>
    and(eq(table.tenantId, tenantId), inArray(table.caseId, caseIds));

  const counts = await tx
    .select({ caseId: checks.caseId, n: count() })
    .from(checks)
    .where(ofPage(checks))
    .groupBy(checks.caseId);
  const codes = await tx
    .select({ caseId: checks.caseId, code: sql<string>`jsonb_array_elements_text(${checks.reasonCodes})` })
    .from(checks)
    .where(and(ofPage(checks), ne(checks.status, 'passed')));
  const matches = await tx
    .select({
      caseId: screeningMatches.caseId,
      open: sql<number>`count(*) filter (where ${inArray(screeningMatches.status, [...OPEN_MATCH])})`.mapWith(
        Number,
      ),
      confirmed:
        sql<number>`count(*) filter (where ${eq(screeningMatches.status, 'confirmed_match')})`.mapWith(
          Number,
        ),
    })
    .from(screeningMatches)
    .where(
      and(ofPage(screeningMatches), inArray(screeningMatches.status, [...OPEN_MATCH, 'confirmed_match'])),
    )
    .groupBy(screeningMatches.caseId);

  for (const [caseId, entry] of found) {
    entry.checkCount = counts.find((c) => c.caseId === caseId)?.n ?? 0;
    const match = matches.find((m) => m.caseId === caseId);
    entry.openMatchCount = match?.open ?? 0;
    entry.confirmedMatchCount = match?.confirmed ?? 0;
    entry.reasonCodes = sortReasonCodes(
      codes
        .filter((c) => c.caseId === caseId)
        .map((c) => c.code)
        .filter(isCheckReasonCode),
    );
  }
  return found;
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
): Promise<({ ok: true } & CaseListPage) | { ok: false }> {
  const position = query.cursor ? decodeCursor(query.cursor) : null;
  if (query.cursor && !position) return { ok: false };
  const search = query.q ? containing(query.q) : null;

  const rows = await tx
    .select({
      caseRow: cases,
      updatedAtText: timestampText(cases.updatedAt),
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
        query.subjectId ? eq(cases.subjectId, query.subjectId) : undefined,
        query.updatedSince ? gte(cases.updatedAt, new Date(query.updatedSince)) : undefined,
        search
          ? or(
              ilike(cases.referenceCode, search),
              ilike(subjects.displayName, search),
              ilike(subjects.registrationNumber, search),
              ilike(subjects.jurisdiction, search),
            )
          : undefined,
        position ? after(cases.updatedAt, cases.id, position) : undefined,
      ),
    )
    .orderBy(desc(cases.updatedAt), desc(cases.id))
    .limit(query.limit + 1);

  const page = rows.slice(0, query.limit);
  const last = page.at(-1);
  const findings = await findingsOf(
    tx,
    tenantId,
    page.map((r) => r.caseRow.id),
  );
  return {
    ok: true,
    cases: page.map(({ caseRow, subject }): CaseListItem => ({
      id: caseRow.id,
      referenceCode: caseRow.referenceCode,
      ...(caseRow.externalSource !== null ? { externalSource: caseRow.externalSource } : {}),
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
      tags: caseRow.tags,
      checkCount: findings.get(caseRow.id)?.checkCount ?? 0,
      reasonCodes: findings.get(caseRow.id)?.reasonCodes ?? [],
      openMatchCount: findings.get(caseRow.id)?.openMatchCount ?? 0,
      confirmedMatchCount: findings.get(caseRow.id)?.confirmedMatchCount ?? 0,
      createdAt: caseRow.createdAt.toISOString(),
      updatedAt: caseRow.updatedAt.toISOString(),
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
