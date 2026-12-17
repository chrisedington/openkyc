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

describe('screening resolution around a decision', () => {
  it.each(['ready_for_review', 'in_review', 'withdrawn', 'awaiting_second_approval'] as const)(
    'resolves a match only before a decision (%s)',
    async (stage) => {
      const { tenantId } = await t.createTenant(`Invented ${stage} Case Studio`);
      const key = await t.createApiKey(tenantId, ['cases:write']);
      const { cookie, userId } = await t.signInMember(tenantId, 'reviewer');
      const created = await t.request(
        '/api/v1/cases',
        withAuth(
          { apiKey: key },
          { method: 'POST', body: { subjectType: 'person', person: { fullName: 'Invented Applicant' } } },
        ),
      );
      expect(created.status).toBe(201);
      const { id: caseId } = (await created.json()) as { id: string };
      const matchId = `match_${stage}`;
      const checkId = `check_${stage}`;
      const evidenceId = `evidence_${stage}`;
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
            riskLevel: 'high',
            possibleMatchCount: 0,
            confirmedSanctionsCount: 0,
            reviewReasons: [],
          },
          { kind: 'worker' },
        );
        await tx.insert(evidence).values({
          id: evidenceId,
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
          evidenceId,
          status: 'false_positive',
        });
        await tx.insert(checks).values({
          id: checkId,
          tenantId,
          caseId,
          kind: 'sanctions_pep',
          label: 'Sanctions',
          status: 'passed',
          detail: 'Possible match dismissed',
        });
        if (stage === 'withdrawn') {
          const withdrawn = await applyCaseTransition(
            tx,
            tenantId,
            caseId,
            { type: 'withdrawn', reason: 'Applicant stopped the review' },
            { kind: 'api' },
          );
          expect(withdrawn).toMatchObject({ ok: true, state: 'withdrawn' });
        } else if (stage === 'in_review' || stage === 'awaiting_second_approval') {
          const reviewer = { kind: 'reviewer' as const, userId, role: 'reviewer' as const };
          const claimed = await applyCaseTransition(tx, tenantId, caseId, { type: 'claimed' }, reviewer);
          expect(claimed).toMatchObject({ ok: true, state: 'in_review' });
          if (stage === 'awaiting_second_approval') {
            const decided = await applyCaseTransition(
              tx,
              tenantId,
              caseId,
              { type: 'decided', outcome: 'approved', reason: 'Review completed', riskLevel: 'high' },
              reviewer,
            );
            expect(decided).toMatchObject({ ok: true, state: 'awaiting_second_approval' });
          }
        }
      });

      if (stage === 'ready_for_review') {
        const blankReason = await t.request(
          `/api/v1/cases/${caseId}/screening/${matchId}/resolve`,
          withAuth({ cookie }, { method: 'POST', body: { status: 'confirmed_match', reason: '   ' } }),
        );
        expect(blankReason.status).toBe(400);
        expect(await blankReason.json()).toMatchObject({ error: 'validation_error' });
      }

      const response = await t.request(
        `/api/v1/cases/${caseId}/screening/${matchId}/resolve`,
        withAuth(
          { cookie },
          { method: 'POST', body: { status: 'confirmed_match', reason: 'Confirmed by reviewer' } },
        ),
      );
      const canResolve = stage === 'ready_for_review' || stage === 'in_review';
      expect(response.status).toBe(canResolve ? 200 : 409);
      if (!canResolve) {
        expect(await response.json()).toMatchObject({ error: 'screening_closed' });
      }
      const [match] = await t.testDb.runtime.db
        .select()
        .from(screeningMatches)
        .where(eq(screeningMatches.id, matchId));
      const [check] = await t.testDb.runtime.db
        .select()
        .from(checks)
        .where(and(eq(checks.id, checkId), eq(checks.tenantId, tenantId)));
      expect(match?.status).toBe(canResolve ? 'confirmed_match' : 'false_positive');
      expect(check?.status).toBe(canResolve ? 'failed' : 'passed');
    },
  );
});
