import { and, desc, eq, inArray, notInArray, sql } from 'drizzle-orm';
import type { z } from 'zod';
import {
  OPEN_SCREENING_STATUSES,
  SCREENING_RESOLUTION_STATES,
  SCREENING_MATCH_STATUSES,
  type ListScreeningQuerySchema,
  type ScreeningMatchStatus,
  type ScreeningQueueItem,
  type ScreeningQueuePage,
} from '@openkyc/core';
import { cases, screeningMatches, type TenantTx } from '@openkyc/db';
import { after, decodeCursor, encodeCursor, timestampText } from './keyset.ts';

export type ListScreeningQuery = z.infer<typeof ListScreeningQuerySchema>;

const OPEN = [...OPEN_SCREENING_STATUSES];
const statusOf = (status: string): ScreeningMatchStatus => {
  const known = SCREENING_MATCH_STATUSES.find((s) => s === status);
  if (!known) throw new Error(`Unknown screening match status ${status}.`);
  return known;
};

/** How many of the workspace's matches each view holds. */
async function countsOf(tx: TenantTx, tenantId: string): Promise<ScreeningQueuePage['counts']> {
  const [row] = await tx
    .select({
      open: sql<number>`(count(*) filter (where ${inArray(screeningMatches.status, OPEN)} and ${inArray(cases.state, [...SCREENING_RESOLUTION_STATES])}))::int`,
      resolved: sql<number>`(count(*) filter (where ${notInArray(screeningMatches.status, OPEN)}))::int`,
    })
    .from(screeningMatches)
    .innerJoin(cases, and(eq(cases.id, screeningMatches.caseId), eq(cases.tenantId, tenantId)))
    .where(eq(screeningMatches.tenantId, tenantId));
  return { open: row?.open ?? 0, resolved: row?.resolved ?? 0 };
}

/**
 * One page of the workspace's screening matches, newest first: those that still need a person, or
 * those someone resolved. Only what the queue shows leaves the server.
 */
export async function listScreening(
  tx: TenantTx,
  tenantId: string,
  query: ListScreeningQuery,
): Promise<({ ok: true } & ScreeningQueuePage) | { ok: false }> {
  const position = query.cursor ? decodeCursor(query.cursor) : null;
  if (query.cursor && !position) return { ok: false };

  const rows = await tx
    .select({
      id: screeningMatches.id,
      caseId: screeningMatches.caseId,
      caseReference: cases.referenceCode,
      subjectName: screeningMatches.subjectName,
      subjectRole: screeningMatches.subjectRole,
      matchedName: screeningMatches.matchedName,
      listName: screeningMatches.listName,
      listCategory: screeningMatches.listCategory,
      matchScore: screeningMatches.matchScore,
      likelyNotAMatch: screeningMatches.jevFalsePositiveProb,
      status: screeningMatches.status,
      createdAt: screeningMatches.createdAt,
      createdAtText: timestampText(screeningMatches.createdAt),
      resolvedAt: screeningMatches.resolvedAt,
    })
    .from(screeningMatches)
    .innerJoin(cases, and(eq(cases.id, screeningMatches.caseId), eq(cases.tenantId, tenantId)))
    .where(
      and(
        eq(screeningMatches.tenantId, tenantId),
        query.view === 'open'
          ? and(
              inArray(screeningMatches.status, OPEN),
              inArray(cases.state, [...SCREENING_RESOLUTION_STATES]),
            )
          : notInArray(screeningMatches.status, OPEN),
        position ? after(screeningMatches.createdAt, screeningMatches.id, position) : undefined,
      ),
    )
    .orderBy(desc(screeningMatches.createdAt), desc(screeningMatches.id))
    .limit(query.limit + 1);

  const page = rows.slice(0, query.limit);
  const last = page.at(-1);
  return {
    ok: true,
    matches: page.map(({ createdAtText: _, createdAt, resolvedAt, status, ...m }): ScreeningQueueItem => ({
      ...m,
      status: statusOf(status),
      createdAt: createdAt.toISOString(),
      resolvedAt: resolvedAt?.toISOString() ?? null,
    })),
    nextCursor: rows.length > query.limit && last ? encodeCursor(last.createdAtText, last.id) : null,
    counts: await countsOf(tx, tenantId),
  };
}
