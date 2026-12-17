import { describe, expect, it } from 'vitest';
import { screeningMatches } from '@openkyc/db';
import { persistInvestigation } from '../src/persist.ts';

describe('screening matches on a rerun', () => {
  it('keeps distinct entries open and reviews legacy matches again', async () => {
    const shown = {
      subjectName: 'Anna Eriksson',
      subjectBirthYear: 1982,
      subjectNationality: 'UTO',
      listName: 'Specimen list',
      listCategory: 'sanctions',
      matchedName: 'Anna Eriksson',
      matchedBirthYear: 1982,
      matchedNationality: 'UTO',
    };
    const rows: Array<
      typeof shown & { status: string; details: { programs: string[]; sourceEntryId?: string } }
    > = [
      { ...shown, status: 'false_positive', details: { programs: ['Specimen'], sourceEntryId: 'one' } },
      { ...shown, status: 'pending', details: { programs: ['Specimen'], sourceEntryId: 'two' } },
    ];
    const inserted: unknown[] = [];
    const tx = {
      delete(table: unknown) {
        return {
          async where() {
            if (table === screeningMatches) rows.splice(1, 1);
          },
        };
      },
      select() {
        return {
          from(table: unknown) {
            return {
              async where() {
                return table === screeningMatches ? rows : [];
              },
            };
          },
        };
      },
      insert(table: unknown) {
        return {
          async values(values: unknown) {
            if (table === screeningMatches) inserted.push(...(Array.isArray(values) ? values : [values]));
          },
        };
      },
      update() {
        return {
          set() {
            return { async where() {} };
          },
        };
      },
    };
    const fresh = ['one', 'two'].map((sourceEntryId) => ({
      ...shown,
      id: `new_${sourceEntryId}`,
      evidenceId: 'ev_specimen',
      matchScore: 0.95,
      riskScore: 0.85,
      status: 'pending',
      details: { programs: ['Specimen'], sourceEntryId },
    }));
    const run = (matches: typeof fresh) =>
      persistInvestigation(
        tx as never,
        { tenantId: 'tenant_specimen', caseId: 'case_specimen', tags: [] },
        {
          evidence: [],
          checks: [],
          ownershipNodes: [],
          screenedNames: ['Anna Eriksson'],
          screeningMatches: matches,
          trace: [],
          recommendation: {},
          rejectedClaimCount: 0,
          modelId: '',
          decisionModelId: '',
          promptVersion: '',
          durationMs: 0,
          riskLevel: 'low',
          riskScore: 0,
          tags: [],
          secondApprovalReasons: [],
        } as never,
        () => 'sealed',
      );
    const result = await run(fresh);

    expect(inserted).toHaveLength(1);
    expect(inserted[0]).toMatchObject({ details: { sourceEntryId: 'two' }, status: 'pending' });
    expect(result.open).toBe(1);

    rows.splice(0, rows.length, {
      ...shown,
      status: 'false_positive',
      details: { programs: ['Specimen'] },
    });
    inserted.length = 0;
    const legacyResult = await run(fresh.slice(0, 1));
    expect(inserted).toHaveLength(1);
    expect(inserted[0]).toMatchObject({ details: { sourceEntryId: 'one' }, status: 'pending' });
    expect(legacyResult.open).toBe(1);
  });
});
