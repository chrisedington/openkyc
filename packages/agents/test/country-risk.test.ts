import { describe, expect, it } from 'vitest';
import {
  BuiltinDeviceIpAdapter,
  DeterministicDecisionAdapter,
  DeterministicModelAdapter,
  LocalSanctionsAdapter,
} from '@openkyc/adapters';
import { DEFAULT_KYC_POLICY, STARTER_KYC_WORKFLOW, type PersonProfile } from '@openkyc/core';
import { runCaseInvestigation, type AgentAdapters } from '../src/index.ts';

const adapters = (): AgentAdapters => ({
  registries: [],
  screening: new LocalSanctionsAdapter(async () => []),
  media: null,
  decisionModel: new DeterministicDecisionAdapter(),
  llm: new DeterministicModelAdapter(),
  deviceIp: new BuiltinDeviceIpAdapter(),
});

const notesFor = async (person: PersonProfile) => {
  const out = await runCaseInvestigation(
    {
      caseId: 'case_country',
      tenantId: 'org_country',
      subjectType: 'person',
      person,
      documents: [],
      policy: DEFAULT_KYC_POLICY,
      workflow: STARTER_KYC_WORKFLOW,
    },
    adapters(),
  );
  return out.recommendation.policyNotes.join(' ');
};

const address = (country: string) => ({ line1: '1 Invented Road', city: 'Invented City', country });

describe('a policy’s high-risk countries', () => {
  it('apply to a nationality given in three letters', async () => {
    expect(await notesFor({ fullName: 'Invented Applicant', nationality: 'IRN' })).toContain(
      'IR is marked high risk',
    );
  });

  it('apply to the country a person lives in, or the passport they will show, not only their nationality', async () => {
    const lives = await notesFor({
      fullName: 'Invented Applicant',
      nationality: 'UTO',
      address: address('MMR'),
    });
    expect(lives).toContain('MM is marked high risk');
    const carries = await notesFor({ fullName: 'Invented Applicant', nationality: 'GB', idCountry: 'PRK' });
    expect(carries).toContain('KP is marked high risk');
    expect(await notesFor({ fullName: 'Invented Applicant', nationality: 'UTO' })).not.toContain('high risk');
  });
});
