import { describe, expect, it, vi } from 'vitest';
import {
  BuiltinDeviceIpAdapter,
  DeterministicDecisionAdapter,
  DeterministicModelAdapter,
  LocalSanctionsAdapter,
} from '@openkyc/adapters';
import { DEFAULT_KYC_POLICY, STARTER_KYC_WORKFLOW } from '@openkyc/core';
import { runCaseInvestigation, type CaseInvestigationInput } from '../src/index.ts';
import { listed, NON_SPECIMEN_MRZ, passport } from './decision-fixtures.ts';

// Screening counts a matching nationality and birth year towards a match. What the application
// leaves out is taken from a passport whose check digits hold, never from a misread one.
async function screenedWith(
  person: NonNullable<CaseInvestigationInput['person']>,
  mrzLines: readonly string[],
) {
  // One unrelated entry, so the list is ready and is searched.
  const screening = new LocalSanctionsAdapter(async () => [listed('Viktor Unrelated')]);
  const screen = vi.spyOn(screening, 'screen');
  await runCaseInvestigation(
    {
      caseId: 'case_screening_facts',
      tenantId: 'org_screening_facts',
      subjectType: 'person',
      person,
      documents: passport(mrzLines),
      policy: DEFAULT_KYC_POLICY,
      workflow: STARTER_KYC_WORKFLOW,
    },
    {
      registries: [],
      screening,
      media: null,
      decisionModel: new DeterministicDecisionAdapter(),
      llm: new DeterministicModelAdapter(),
      deviceIp: new BuiltinDeviceIpAdapter(),
    },
  );
  const query = screen.mock.calls[0]?.[0];
  return { nationality: query?.nationality, birthYear: query?.birthYear };
}

describe('screening a person', () => {
  it('takes the nationality and birth year the application leaves out from the passport', async () => {
    expect(await screenedWith({ fullName: 'Anna Maria Eriksson' }, NON_SPECIMEN_MRZ)).toEqual({
      nationality: 'XXA',
      birthYear: 1974,
    });
    expect(
      await screenedWith({ fullName: 'Anna Maria Eriksson', nationality: ' ' }, NON_SPECIMEN_MRZ),
    ).toEqual({
      nationality: 'XXA',
      birthYear: 1974,
    });
  });

  it('keeps what the application gives', async () => {
    const person = { fullName: 'Anna Maria Eriksson', nationality: 'GB', dateOfBirth: '1980-01-01' };
    expect(await screenedWith(person, NON_SPECIMEN_MRZ)).toEqual({ nationality: 'GB', birthYear: 1980 });
  });

  it('takes nothing from a passport whose check digits do not hold', async () => {
    const misread = NON_SPECIMEN_MRZ.map((line, i) => (i === 1 ? line.replace('7408122', '7408123') : line));
    expect(await screenedWith({ fullName: 'Anna Maria Eriksson' }, misread)).toEqual({
      nationality: undefined,
      birthYear: undefined,
    });
  });
});
