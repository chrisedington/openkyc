import { describe, expect, it } from 'vitest';
import {
  BuiltinDeviceIpAdapter,
  DeterministicDecisionAdapter,
  DeterministicModelAdapter,
  LocalSanctionsAdapter,
} from '@openkyc/adapters';
import {
  CHECK_KINDS,
  DEFAULT_KYB_POLICY,
  DEFAULT_KYC_POLICY,
  STARTER_KYB_WORKFLOW,
  STARTER_KYC_WORKFLOW,
  type CheckKind,
  type PolicyConfig,
} from '@openkyc/core';
import { runCaseInvestigation, type AgentAdapters, type CaseInvestigationOutput } from '../src/index.ts';
import { codesOf, expectEveryNonPassCoded } from './reason-code-assertions.ts';

// Nothing configured: no registry, no media source, an empty sanctions list, no model.
const nothingConfigured = (): AgentAdapters => ({
  registries: [],
  screening: new LocalSanctionsAdapter(async () => []),
  media: null,
  decisionModel: new DeterministicDecisionAdapter(),
  llm: new DeterministicModelAdapter(),
  deviceIp: new BuiltinDeviceIpAdapter(),
});

const requiringEverything = (base: PolicyConfig, kinds: readonly CheckKind[]): PolicyConfig => ({
  ...base,
  requiredChecks: [...kinds],
  autoApprove: {
    enabled: true,
    maxRiskLevel: 'medium',
    trustBuiltInLiveness: true,
    trustAddressProof: true,
    requireConsensus: false,
  },
});

const KYC_KINDS = CHECK_KINDS.filter(
  (k) =>
    !['company_registry', 'ownership_ubo', 'directors', 'corporate_documents', 'business_activity'].includes(
      k,
    ),
);
const KYB_KINDS = CHECK_KINDS.filter(
  (k) => !['id_document', 'liveness_face', 'proof_of_address'].includes(k),
);

function statusOf(output: CaseInvestigationOutput, kind: CheckKind): string {
  return output.checks.find((c) => c.kind === kind)?.status ?? 'missing';
}

describe('a required check with nothing to check never passes', () => {
  it('for a person who submitted nothing', async () => {
    const output = await runCaseInvestigation(
      {
        caseId: 'case_fail_closed_kyc',
        tenantId: 'org_fail_closed',
        subjectType: 'person',
        person: { fullName: 'Anna Maria Eriksson', dateOfBirth: '1974-08-12', nationality: 'UTO' },
        documents: [],
        policy: requiringEverything(DEFAULT_KYC_POLICY, KYC_KINDS),
        workflow: STARTER_KYC_WORKFLOW,
      },
      nothingConfigured(),
    );
    const passed = KYC_KINDS.filter((k) => statusOf(output, k) === 'passed');
    expect(passed).toEqual([]);
    expect(output.allChecksPassed).toBe(false);
    expectEveryNonPassCoded(output.checks);
    expect(codesOf(output.checks, 'sanctions_pep')).toEqual(['PROVIDER_NOT_CONFIGURED']);
  });

  it('for a person whose uploads the server could not read', async () => {
    const output = await runCaseInvestigation(
      {
        caseId: 'case_fail_closed_unread',
        tenantId: 'org_fail_closed',
        subjectType: 'person',
        person: { fullName: 'Anna Maria Eriksson', dateOfBirth: '1974-08-12', nationality: 'UTO' },
        documents: [
          { id: 'ev_id', kind: 'id_document', filename: 'passport.jpg' },
          { id: 'ev_selfie', kind: 'selfie', filename: 'selfie.jpg' },
          { id: 'ev_poa', kind: 'proof_of_address', filename: 'statement.pdf' },
        ],
        policy: requiringEverything(DEFAULT_KYC_POLICY, ['id_document', 'liveness_face', 'proof_of_address']),
        workflow: STARTER_KYC_WORKFLOW,
      },
      nothingConfigured(),
    );
    for (const kind of ['id_document', 'liveness_face', 'proof_of_address'] as const) {
      expect([kind, statusOf(output, kind)]).not.toEqual([kind, 'passed']);
    }
    expect(output.allChecksPassed).toBe(false);
    expectEveryNonPassCoded(output.checks);
    expect(codesOf(output.checks, 'id_document')).toEqual(['DOCUMENT_NOT_READ']);
    expect(codesOf(output.checks, 'liveness_face')).toEqual(['SELFIE_NOT_VERIFIED']);
    expect(codesOf(output.checks, 'proof_of_address')).toEqual(['PROOF_OF_ADDRESS_NOT_READ']);
  });

  it('for a company no registry could look up', async () => {
    const output = await runCaseInvestigation(
      {
        caseId: 'case_fail_closed_kyb',
        tenantId: 'org_fail_closed',
        subjectType: 'business',
        business: {
          legalName: 'Northwind Specimen Trading Ltd',
          jurisdiction: 'GB',
          registrationNumber: '00000000',
        },
        documents: [],
        policy: requiringEverything(DEFAULT_KYB_POLICY, KYB_KINDS),
        workflow: STARTER_KYB_WORKFLOW,
      },
      nothingConfigured(),
    );
    const passed = KYB_KINDS.filter((k) => statusOf(output, k) === 'passed');
    expect(passed).toEqual([]);
    expect(output.allChecksPassed).toBe(false);
    expectEveryNonPassCoded(output.checks);
    expect(codesOf(output.checks, 'company_registry')).toEqual(['PROVIDER_NOT_CONFIGURED']);
  });

  it('reports adverse media as not run when no source is configured', async () => {
    const output = await runCaseInvestigation(
      {
        caseId: 'case_fail_closed_media',
        tenantId: 'org_fail_closed',
        subjectType: 'person',
        person: { fullName: 'Anna Maria Eriksson', dateOfBirth: '1974-08-12', nationality: 'UTO' },
        documents: [],
        policy: requiringEverything(DEFAULT_KYC_POLICY, ['adverse_media']),
        workflow: STARTER_KYC_WORKFLOW,
      },
      nothingConfigured(),
    );
    expect(statusOf(output, 'adverse_media')).toBe('review');
    expectEveryNonPassCoded(output.checks);
    expect(codesOf(output.checks, 'adverse_media')).toEqual(['PROVIDER_NOT_CONFIGURED']);
  });
});

describe('a screening lookup that fails', () => {
  it('sends the case to a person instead of clearing the name', async () => {
    const adapters = nothingConfigured();
    adapters.screening = {
      descriptor: adapters.screening.descriptor,
      coverage: async () => ({ ready: true, detail: 'remote list' }),
      screen: async () => {
        throw new Error('HTTP 503');
      },
    };
    const output = await runCaseInvestigation(
      {
        caseId: 'case_fail_closed_outage',
        tenantId: 'org_fail_closed',
        subjectType: 'person',
        person: { fullName: 'Anna Maria Eriksson', dateOfBirth: '1974-08-12', nationality: 'UTO' },
        documents: [],
        policy: requiringEverything(DEFAULT_KYC_POLICY, ['sanctions_pep']),
        workflow: STARTER_KYC_WORKFLOW,
      },
      adapters,
    );
    expect(statusOf(output, 'sanctions_pep')).toBe('review');
    expect(output.allChecksPassed).toBe(false);
    const said = output.recommendation.claims.map((c) => c.text).join(' ');
    expect(said).not.toMatch(/screening clear/i);
    expect(said).toMatch(/could not run/i);
    expectEveryNonPassCoded(output.checks);
    expect(codesOf(output.checks, 'sanctions_pep')).toEqual(['PROVIDER_UNREACHABLE']);
  });
});

const boom = async (): Promise<never> => {
  throw new Error('HTTP 503');
};

const failing = (): AgentAdapters => {
  const base = nothingConfigured();
  return {
    ...base,
    registries: [
      {
        descriptor: {
          id: 'down-registry',
          family: 'registry',
          name: 'Down registry',
          description: '',
          costTier: 'free',
          requiresCredentials: false,
        },
        supportsJurisdiction: () => true,
        lookupCompany: boom,
      },
    ],
    screening: {
      descriptor: base.screening.descriptor,
      coverage: async () => ({ ready: true, detail: 'remote' }),
      screen: boom,
    },
    media: {
      descriptor: {
        id: 'down-media',
        family: 'media',
        name: 'Down media',
        description: '',
        costTier: 'free',
        requiresCredentials: false,
      },
      search: boom,
    },
  };
};

describe('when every provider fails', () => {
  it('no check passes for a company', async () => {
    const output = await runCaseInvestigation(
      {
        caseId: 'case_all_down_kyb',
        tenantId: 'org_fail_closed',
        subjectType: 'business',
        business: {
          legalName: 'Northwind Specimen Trading Ltd',
          jurisdiction: 'GB',
          registrationNumber: '00000000',
        },
        documents: [],
        policy: requiringEverything(DEFAULT_KYB_POLICY, [
          'company_registry',
          'sanctions_pep',
          'adverse_media',
        ]),
        workflow: STARTER_KYB_WORKFLOW,
      },
      failing(),
    );
    for (const kind of ['company_registry', 'sanctions_pep', 'adverse_media'] as const) {
      expect([kind, statusOf(output, kind)]).toEqual([kind, 'review']);
    }
    expect(output.checks.find((c) => c.kind === 'company_registry')?.detail).toMatch(/could not be reached/);
    expect(output.allChecksPassed).toBe(false);
    expectEveryNonPassCoded(output.checks);
    for (const kind of ['company_registry', 'sanctions_pep', 'adverse_media'] as const) {
      expect([kind, codesOf(output.checks, kind)]).toEqual([kind, ['PROVIDER_UNREACHABLE']]);
    }
  });
});
