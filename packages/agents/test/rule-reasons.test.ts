import { describe, expect, it } from 'vitest';
import {
  BuiltinDeviceIpAdapter,
  DeterministicDecisionAdapter,
  DeterministicModelAdapter,
  LocalSanctionsAdapter,
} from '@openkyc/adapters';
import {
  DEFAULT_KYC_POLICY,
  STARTER_KYC_QUESTIONNAIRE,
  STARTER_KYC_WORKFLOW,
  type QuestionnaireAnswers,
  type WorkflowDefinition,
} from '@openkyc/core';
import { runCaseInvestigation, type AgentAdapters } from '../src/index.ts';

const adapters = (): AgentAdapters => ({
  registries: [],
  screening: new LocalSanctionsAdapter(async () => []),
  media: null,
  decisionModel: new DeterministicDecisionAdapter(),
  llm: new DeterministicModelAdapter(),
  deviceIp: new BuiltinDeviceIpAdapter(),
});

const answers = (isPep: boolean): QuestionnaireAnswers => ({
  employment_status: 'employed',
  source_of_funds: ['salary'],
  expected_monthly_volume_usd: 2000,
  is_pep: isPep,
  ...(isPep ? { pep_role: 'Member of an invented city council' } : {}),
  us_tax_person: false,
  attestation: true,
});

const investigate = (workflow: WorkflowDefinition, isPep: boolean) =>
  runCaseInvestigation(
    {
      caseId: 'case_rules',
      tenantId: 'org_rules',
      subjectType: 'person',
      person: { fullName: 'Anna Maria Eriksson', dateOfBirth: '1974-08-12', nationality: 'UTO' },
      documents: [],
      policy: DEFAULT_KYC_POLICY,
      workflow,
      questionnaire: { template: STARTER_KYC_QUESTIONNAIRE, answers: answers(isPep) },
    },
    adapters(),
  );

describe('rules that need a person', () => {
  it('carry a questionnaire’s second approval out of the investigation, with or without a flow rule relaying it', async () => {
    const pep = await investigate(STARTER_KYC_WORKFLOW, true);
    expect(pep.secondApprovalReasons).toEqual([
      'Applicant self-declared PEP status; requires senior second approval.',
      'Questionnaire triggered senior second approval.',
    ]);

    const noBranches = await investigate({ ...STARTER_KYC_WORKFLOW, branches: [] }, true);
    expect(noBranches.secondApprovalReasons).toEqual([
      'Applicant self-declared PEP status; requires senior second approval.',
    ]);

    const notPep = await investigate(STARTER_KYC_WORKFLOW, false);
    expect(notPep.secondApprovalReasons).toEqual([]);
  });

  it('carry a flow branch’s review reason out, so the case cannot approve itself', async () => {
    const reviewUto: WorkflowDefinition = {
      ...STARTER_KYC_WORKFLOW,
      branches: [
        {
          id: 'br-uto',
          name: 'Review Utopia',
          sourceNodeId: 's-doc',
          condition: { kind: 'country_in', countries: ['UTO'] },
          action: { kind: 'route_review', reason: 'Every applicant from Utopia gets a person.' },
        },
      ],
    };
    const output = await investigate(reviewUto, false);
    expect(output.reviewReasons).toEqual(['Every applicant from Utopia gets a person.']);
    expect(output.eligibleForAutoApprove).toBe(false);
  });
});
