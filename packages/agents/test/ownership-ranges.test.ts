import { describe, expect, it } from 'vitest';
import type { RegistryAdapter, RegistryCompanyRecord } from '@openkyc/adapters';
import { DEFAULT_KYB_POLICY, STARTER_KYB_WORKFLOW } from '@openkyc/core';
import { EvidenceLedger } from '../src/ledger.ts';
import { runRegistryAndOwnershipSpecialist } from '../src/specialist-registry.ts';
import { agentAdapters } from './agent-adapters.ts';

const NOW = new Date('2026-12-17T00:00:00Z');

const root: RegistryCompanyRecord = {
  provider: 'Specimen registry',
  jurisdiction: 'GB',
  registrationNumber: '00000000',
  legalName: 'Northwind Specimen Trading Ltd',
  status: 'active',
  officers: [],
  owners: [
    { name: 'Invented Founder', kind: 'person', ownershipPercent: 51 },
    {
      name: 'Range Holdings Ltd',
      kind: 'company',
      jurisdiction: 'GB',
      registrationNumber: '00000001',
      ...{ ownershipPercent: 26, ownershipPercentMax: 50 },
    },
  ],
  raw: {},
};

const holding: RegistryCompanyRecord = {
  ...root,
  registrationNumber: '00000001',
  legalName: 'Range Holdings Ltd',
  owners: [
    { name: 'Invented Second Owner', kind: 'person', ...{ ownershipPercent: 75, ownershipPercentMax: 100 } },
  ],
};

const registry: RegistryAdapter = {
  descriptor: {
    id: 'specimen-registry',
    family: 'registry',
    name: 'Specimen registry',
    description: '',
    costTier: 'free',
    requiresCredentials: false,
  },
  supportsJurisdiction: () => true,
  lookupCompany: async ({ registrationNumber }) =>
    registrationNumber === root.registrationNumber
      ? root
      : registrationNumber === holding.registrationNumber
        ? holding
        : null,
};

describe('ownership percentage bands', () => {
  it('reviews a possible second UBO instead of clearing ownership', async () => {
    const output = await runRegistryAndOwnershipSpecialist(
      {
        caseId: 'case_ownership_ranges',
        tenantId: 'org_ownership_ranges',
        subjectType: 'business',
        business: {
          legalName: root.legalName,
          jurisdiction: root.jurisdiction,
          registrationNumber: root.registrationNumber,
        },
        documents: [],
        policy: DEFAULT_KYB_POLICY,
        workflow: STARTER_KYB_WORKFLOW,
        now: NOW,
      },
      agentAdapters({ registries: [registry] }),
      new EvidenceLedger(NOW),
    );
    const ownership = output.checks.find((check) => check.kind === 'ownership_ubo');
    expect(ownership?.status).toBe('review');
    expect(ownership?.reasonCodes).toContain('BENEFICIAL_OWNER_NOT_RESOLVED');
    expect(output.ownershipNodes.filter((node) => node.isUbo).map((node) => node.name)).toEqual([
      'Invented Founder',
    ]);
    expect(output.claims.find((claim) => claim.text.includes('beneficial ownership'))?.tone).toBe('warning');
  });
});
