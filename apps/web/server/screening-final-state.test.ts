import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { applyCaseTransition, checks, evidence, screeningMatches, withTenant } from '@openkyc/db';
import { createTestServer, withAuth, type TestServer } from './test-harness.ts';

let t: TestServer;

beforeAll(async () => {
  t = await createTestServer();
}, 60_000);

afterAll(async () => {
  await t?.close();
});

describe('screening resolution after a final decision', () => {
  it('leaves a withdrawn case and its screening record unchanged', async () => {
    const { tenantId } = await t.createTenant('Invented Final Case Studio');
    const key = await t.createApiKey(tenantId, ['cases:write']);
    const { cookie } = await t.signInMember(tenantId, 'reviewer');
    const created = await t.request(
      '/api/v1/cases',
      withAuth(
        { apiKey: key },
        { method: 'POST', body: { subjectType: 'person', person: { fullName: 'Invented Applicant' } } },
      ),
    );
    expect(created.status).toBe(201);
    const { id: caseId } = (await created.json()) as { id: string };
    const matchId = 'match_final_case';
    const checkId = 'check_final_case';
    await withTenant(t.testDb.runtime.db, tenantId, async (tx) => {
      await applyCaseTransition(
        tx,
        tenantId,
        caseId,
        { type: 'applicant_submitted', requiredInputsPresent: true },
        { kind: 'applicant' },
      );
      await applyCaseTransition(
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
      await tx.insert(evidence).values({
        id: 'evidence_final_case',
        tenantId,
        caseId,
        citationNumber: 1,
        kind: 'sanctions_entry',
        title: 'Invented list entry',
        source: 'fixture',
      });
      await tx.insert(screeningMatches).values({
        id: matchId,
        tenantId,
        caseId,
        subjectName: 'Invented Applicant',
        listName: 'Fixture list',
        listCategory: 'sanctions',
        matchedName: 'Invented Applicant',
        matchScore: 0.91,
        riskScore: 0.8,
        evidenceId: 'evidence_final_case',
      });
      await tx.insert(checks).values({
        id: checkId,
        tenantId,
        caseId,
        kind: 'sanctions_pep',
        label: 'Sanctions',
        status: 'review',
        detail: 'One possible match',
      });
      const withdrawn = await applyCaseTransition(
        tx,
        tenantId,
        caseId,
        { type: 'withdrawn', reason: 'Applicant stopped the review' },
        { kind: 'api' },
      );
      expect(withdrawn).toMatchObject({ ok: true, state: 'withdrawn' });
    });

    const response = await t.request(
      `/api/v1/cases/${caseId}/screening/${matchId}/resolve`,
      withAuth(
        { cookie },
        { method: 'POST', body: { status: 'false_positive', reason: 'Different person' } },
      ),
    );
    expect(response.status).toBe(409);
    const [match] = await t.testDb.runtime.db
      .select()
      .from(screeningMatches)
      .where(eq(screeningMatches.id, matchId));
    const [check] = await t.testDb.runtime.db
      .select()
      .from(checks)
      .where(and(eq(checks.id, checkId), eq(checks.tenantId, tenantId)));
    expect(match?.status).toBe('pending');
    expect(check?.status).toBe('review');
  });
});
