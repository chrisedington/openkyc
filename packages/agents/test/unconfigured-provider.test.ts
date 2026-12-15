import { describe, expect, it } from 'vitest';
import {
  BuiltinDeviceIpAdapter,
  DeterministicDecisionAdapter,
  DeterministicModelAdapter,
  LocalSanctionsAdapter,
} from '@openkyc/adapters';
import { DEFAULT_KYC_POLICY, STARTER_KYC_WORKFLOW } from '@openkyc/core';
import { runCaseInvestigation } from '../src/index.ts';

describe('a check the workflow asks for but no provider can run', () => {
  it('goes to a person and blocks automatic approval', async () => {
    const policy = {
      ...DEFAULT_KYC_POLICY,
      requiredChecks: [...new Set([...DEFAULT_KYC_POLICY.requiredChecks, 'adverse_media' as const])],
      autoApprove: { enabled: true, maxRiskLevel: 'medium' as const },
    };
    const output = await runCaseInvestigation(
      {
        caseId: 'case_unconfigured',
        tenantId: 'org_unconfigured',
        subjectType: 'person',
        person: { fullName: 'Anna Maria Eriksson', dateOfBirth: '1974-08-12', nationality: 'UTO' },
        documents: [],
        policy,
        workflow: STARTER_KYC_WORKFLOW,
      },
      {
        registries: [],
        screening: new LocalSanctionsAdapter(async () => []),
        media: null,
        decisionModel: new DeterministicDecisionAdapter(),
        llm: new DeterministicModelAdapter(),
        deviceIp: new BuiltinDeviceIpAdapter(),
      },
    );

    const media = output.checks.find((c) => c.kind === 'adverse_media');
    expect(media?.status).toBe('review');
    expect(output.allChecksPassed).toBe(false);
  });
});
