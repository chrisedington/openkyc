import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { ScreeningMatchStatus, ScreeningQueuePage } from '@openkyc/core';
import { applyCaseTransition, evidence, screeningMatches, withTenant } from '@openkyc/db';
import { createApiFixture, type ApiFixture } from './api-test-fixture.ts';

// The screening queue: what still needs a person, apart from what someone resolved, newest first,
// one workspace's only.

let api: ApiFixture;
const byName = new Map<string, string>();
const id = (prefix: string) => `${prefix}_${randomUUID().slice(0, 10)}`;

async function addMatches(
  tenantId: string,
  caseId: string,
  matches: Array<{ name: string; status: ScreeningMatchStatus; minutesAgo: number }>,
) {
  await withTenant(api.runtime.db, tenantId, async (tx) => {
    const evidenceId = id('evd');
    await tx.insert(evidence).values({
      id: evidenceId,
      tenantId,
      caseId,
      citationNumber: 1,
      kind: 'sanctions_entry',
      title: 'List entry',
      source: 'fixture',
    });
    for (const m of matches) {
      const matchId = id('scm');
      byName.set(m.name, matchId);
      await tx.insert(screeningMatches).values({
        id: matchId,
        tenantId,
        caseId,
        subjectName: m.name,
        subjectRole: 'beneficial_owner',
        listName: 'Fixture list',
        listCategory: 'sanctions',
        matchedName: `${m.name} (list)`,
        matchScore: 0.91,
        riskScore: 0.8,
        jevFalsePositiveProb: 0.7,
        status: m.status,
        evidenceId,
        details: { note: 'kept on the server' },
        createdAt: new Date(Date.now() - m.minutesAgo * 60_000),
      });
    }
  });
}

async function readyForReview(tenantId: string, caseId: string) {
  await withTenant(api.runtime.db, tenantId, async (tx) => {
    const submitted = await applyCaseTransition(
      tx,
      tenantId,
      caseId,
      { type: 'applicant_submitted', requiredInputsPresent: true },
      { kind: 'applicant' },
    );
    expect(submitted).toMatchObject({ ok: true, state: 'investigating' });
    const investigated = await applyCaseTransition(
      tx,
      tenantId,
      caseId,
      {
        type: 'investigation_completed',
        allChecksPassed: false,
        riskLevel: 'medium',
        possibleMatchCount: 1,
        confirmedSanctionsCount: 0,
        reviewReasons: [],
      },
      { kind: 'worker' },
    );
    expect(investigated).toMatchObject({ ok: true, state: 'ready_for_review' });
  });
}

beforeAll(async () => {
  api = await createApiFixture();
  const first = await api.createKycCase(api.keyA);
  const second = await api.createKycCase(api.keyA);
  await readyForReview(api.tenantA, first.id);
  await readyForReview(api.tenantA, second.id);
  await addMatches(api.tenantA, first.id, [
    { name: 'Lena Varga', status: 'pending', minutesAgo: 1 },
    { name: 'Tomas Lindqvist', status: 'false_positive', minutesAgo: 2 },
    { name: 'Ines Okafor', status: 'escalated', minutesAgo: 3 },
  ]);
  await addMatches(api.tenantA, second.id, [
    { name: 'Priya Nair', status: 'pending', minutesAgo: 4 },
    { name: 'Daniel Reyes', status: 'confirmed_match', minutesAgo: 5 },
  ]);
  const other = await api.createKycCase(api.keyB);
  await readyForReview(api.tenantB, other.id);
  await addMatches(api.tenantB, other.id, [{ name: 'Other Workspace', status: 'pending', minutesAgo: 0 }]);
  const closed = await api.createKycCase(api.keyA);
  await readyForReview(api.tenantA, closed.id);
  await addMatches(api.tenantA, closed.id, [{ name: 'Withdrawn Match', status: 'pending', minutesAgo: 0 }]);
  await withTenant(api.runtime.db, api.tenantA, async (tx) => {
    const withdrawn = await applyCaseTransition(
      tx,
      api.tenantA,
      closed.id,
      { type: 'withdrawn', reason: 'Applicant stopped the review' },
      { kind: 'api' },
    );
    expect(withdrawn).toMatchObject({ ok: true, state: 'withdrawn' });
  });
}, 60_000);

afterAll(async () => {
  await api?.drop();
});

const list = async (query: string, key = api.keyA) => {
  const res = await api.call(key, 'GET', `/api/v1/screening${query}`);
  return { status: res.status, body: (await res.json()) as ScreeningQueuePage };
};
const names = (page: ScreeningQueuePage) => page.matches.map((m) => m.subjectName);

describe('the screening queue', () => {
  it('lists what needs a person by default, newest first, and counts both views', async () => {
    const { status, body } = await list('');
    expect(status).toBe(200);
    expect(names(body)).toEqual(['Lena Varga', 'Ines Okafor', 'Priya Nair']);
    expect(body.counts).toEqual({ open: 3, resolved: 2 });
    expect(body.matches[0]).toMatchObject({
      matchedName: 'Lena Varga (list)',
      subjectRole: 'beneficial_owner',
      likelyNotAMatch: 0.7,
      status: 'pending',
      resolvedAt: null,
    });
    expect(body.matches[0]?.caseReference).toMatch(/^KYC-/);
    // Only what the queue shows leaves the server.
    expect(Object.keys(body.matches[0] ?? {})).not.toContain('details');
    expect(Object.keys(body.matches[0] ?? {})).not.toContain('evidenceId');
  });

  it('lists what someone resolved apart', async () => {
    const { body } = await list('?view=resolved');
    expect(names(body)).toEqual(['Tomas Lindqvist', 'Daniel Reyes']);
  });

  it('does not send a closed case with an unresolved match back to the reviewer queue', async () => {
    const { body } = await list('');
    expect(names(body)).not.toContain('Withdrawn Match');
    expect(body.counts).toEqual({ open: 3, resolved: 2 });
  });

  it('pages through a view once each', async () => {
    const seen: string[] = [];
    let cursor: string | null = null;
    let pages = 0;
    do {
      const { body } = await list(`?limit=2${cursor ? `&cursor=${cursor}` : ''}`);
      seen.push(...names(body));
      cursor = body.nextCursor;
      pages++;
    } while (cursor && pages < 5);
    expect(pages).toBe(2);
    expect(seen).toEqual(['Lena Varga', 'Ines Okafor', 'Priya Nair']);
  });

  it('shows one workspace only', async () => {
    const { body } = await list('', api.keyB);
    expect(names(body)).toEqual(['Other Workspace']);
    expect(body.counts).toEqual({ open: 1, resolved: 0 });
    expect(body.matches.map((m) => m.id)).not.toContain(byName.get('Lena Varga'));
  });

  it('refuses an unknown view and a cursor it did not write', async () => {
    expect((await list('?view=pending')).status).toBe(400);
    const bad = await list('?cursor=not-a-cursor');
    expect(bad.status).toBe(400);
    expect((bad.body as unknown as { error: string }).error).toBe('invalid_cursor');
  });
});
