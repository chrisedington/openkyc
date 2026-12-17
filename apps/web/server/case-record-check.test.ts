import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  BuiltinDeviceIpAdapter,
  DeterministicDecisionAdapter,
  DeterministicModelAdapter,
  LocalSanctionsAdapter,
  type RecordCheckAdapter,
} from '@openkyc/adapters';
import { runCaseInvestigation } from '@openkyc/agents';
import {
  DEFAULT_KYC_POLICY,
  diditRecordService,
  STARTER_KYC_WORKFLOW,
  type RecordService,
} from '@openkyc/core';
import { getOrCreateTenantDek, withTenant } from '@openkyc/db';
import { persistInvestigation } from '@openkyc/pipeline';
import { createTestServer, withAuth, type TestServer } from './test-harness.ts';

// A record check's result, stored as an investigation stores it and read back through the case
// API: what a reviewer sees, cited, and nothing a record source sent back beyond how it compared.

let t: TestServer;

beforeAll(async () => {
  t = await createTestServer();
}, 60_000);

afterAll(async () => {
  await t?.close();
});

// Invented people only.
const PERSON = {
  fullName: 'Anna Maria Eriksson',
  dateOfBirth: '1984-03-12',
  nationality: 'GB',
  address: { line1: '1 Test Street', city: 'Testville', postalCode: 'TE1 1ST', country: 'GB' },
};

const didit: RecordCheckAdapter = {
  descriptor: {
    id: 'didit',
    family: 'identity_records',
    name: 'Didit record checks',
    description: '',
    costTier: 'low_cost',
    requiresCredentials: true,
  },
  check: async ({ service }) => ({
    serviceId: service.id,
    outcome: 'partial_match',
    fields: { full_name: 'full_match', address: 'partial_match' },
    reference: 'ref-invented-1',
  }),
};

describe('a record check on a case', () => {
  it('is stored with its sources cited, and shown on the case', async () => {
    const { tenantId } = await t.createTenant('Records Case');
    const key = await t.createApiKey(tenantId, ['cases:read', 'cases:write']);
    const created = await t.request(
      '/api/v1/cases',
      withAuth({ apiKey: key }, { method: 'POST', body: { subjectType: 'person', person: PERSON } }),
    );
    const { id: caseId } = (await created.json()) as { id: string };

    const output = await runCaseInvestigation(
      {
        caseId,
        tenantId,
        subjectType: 'person',
        recordConsent: true,
        person: PERSON,
        documents: [],
        policy: { ...DEFAULT_KYC_POLICY, requiredChecks: ['identity_records'] },
        workflow: STARTER_KYC_WORKFLOW,
        runId: 'job_records',
      },
      {
        registries: [],
        screening: new LocalSanctionsAdapter(async () => []),
        media: null,
        decisionModel: new DeterministicDecisionAdapter(),
        llm: new DeterministicModelAdapter(),
        deviceIp: new BuiltinDeviceIpAdapter(),
        records: [
          { adapter: didit, services: [diditRecordService('gbr_kingdom_residential') as RecordService] },
        ],
      },
    );
    const { runtime } = t.server;
    await withTenant(runtime.db, tenantId, async (tx) => {
      const dek = await getOrCreateTenantDek(tx, runtime.crypto, tenantId);
      await persistInvestigation(tx, { tenantId, caseId, tags: [] }, output, (value) =>
        runtime.crypto.encryptJson(dek, tenantId, value),
      );
    });

    const res = await t.request(`/api/v1/cases/${caseId}`, withAuth({ apiKey: key }));
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      checks: Array<{
        kind: string;
        status: string;
        reasonCodes: string[];
        evidenceIds: string[];
        data: unknown;
      }>;
    };
    const record = body.checks.find((c) => c.kind === 'identity_records');
    expect(record).toMatchObject({ status: 'review', reasonCodes: ['RECORD_PARTIAL_MATCH'] });
    expect(record?.evidenceIds).toHaveLength(1);
    expect(record?.data).toMatchObject({
      results: [
        {
          provider: 'didit',
          serviceId: 'gbr_kingdom_residential',
          outcome: 'partial_match',
          fields: { full_name: 'full_match', address: 'partial_match' },
          from: { first_name: 'application', last_name: 'application', address: 'application' },
          reference: 'ref-invented-1',
        },
      ],
    });
    // The values sent are the case's own; the check keeps how they compared, not the values.
    expect(JSON.stringify(record?.data)).not.toContain('Test Street');
  });
});
