import { describe, expect, it } from 'vitest';
import { BuiltinDeviceIpAdapter } from '@openkyc/adapters';
import {
  cases,
  deviceIpReports,
  evidence,
  livenessSessions,
  questionnaireResponses,
  subjects,
  tenantKeys,
  type DbRuntime,
  type TenantTx,
} from '@openkyc/db';
import { loadInvestigationInput } from '../src/load-input.ts';

function workerTx(
  deviceReport: Record<string, unknown>,
  caseOverrides: Record<string, unknown> = {},
): { runtime: DbRuntime; tx: TenantTx } {
  const rows = new Map<unknown, unknown[]>([
    [
      cases,
      [
        {
          state: 'investigating',
          subjectId: 'subject-1',
          subjectType: 'person',
          tags: [],
          applicantConsentedAt: null,
          workflowSnapshot: { steps: [] },
          ...caseOverrides,
        },
      ],
    ],
    [subjects, [{ encryptedProfile: 'profile' }]],
    [tenantKeys, [{ wrappedDek: 'wrapped' }]],
    [evidence, []],
    [livenessSessions, []],
    [questionnaireResponses, []],
    [
      deviceIpReports,
      [{ ipAddress: '198.51.100.20', fingerprintHash: 'fixture-fingerprint', report: deviceReport }],
    ],
  ]);
  const tx = {
    select: () => ({
      from: (table: unknown) => ({
        where: () => {
          const found = async () => rows.get(table) ?? [];
          // A read may be awaited after where or orderBy, or cut short with limit.
          return Object.assign(found(), {
            limit: found,
            orderBy: () => Object.assign(found(), { limit: found }),
          });
        },
      }),
    }),
  } as unknown as TenantTx;
  const runtime = {
    crypto: {
      unwrapDek: () => Buffer.alloc(32),
      decryptJson: () => ({ name: 'Alex Example' }),
    },
  } as unknown as DbRuntime;
  return { runtime, tx };
}

describe('investigation input', () => {
  it('only permits record checks when the recorded notice included that step', async () => {
    const consent = new Date('2026-12-17T09:00:00Z');
    const noticeWithRecords = { steps: [{ kind: 'identity_records', enabled: true }] };
    const noticeWithoutRecords = { steps: [{ kind: 'id_document', enabled: true }] };
    const load = async (applicantConsentedAt: Date | null, workflowSnapshot: typeof noticeWithRecords) => {
      const { runtime, tx } = workerTx({}, { applicantConsentedAt, workflowSnapshot });
      return (await loadInvestigationInput(runtime, tx, 'tenant-1', 'case-1'))?.input.recordConsent;
    };

    expect(await load(null, noticeWithRecords)).toBe(false);
    expect(await load(consent, noticeWithoutRecords)).toBe(false);
    expect(await load(consent, noticeWithRecords)).toBe(true);
  });

  it('keeps a saved duplicate device signal when the worker reloads a case', async () => {
    const { runtime, tx } = workerTx({
      userAgent: 'Mozilla/5.0',
      duplicateFingerprintCaseIds: ['other-case'],
    });
    const loaded = await loadInvestigationInput(runtime, tx, 'tenant-1', 'case-1');
    expect(loaded).not.toBeNull();
    const report = await new BuiltinDeviceIpAdapter().analyze(loaded!.input.deviceIpInput!);
    expect(report.riskPoints).toBe(18);
    expect(report.warnings).toContain('Device fingerprint seen on 1 other case in this tenant.');
  });

  it('keeps the place found when the applicant submitted, without looking it up again', async () => {
    const { runtime, tx } = workerTx({
      userAgent: 'Mozilla/5.0',
      countryCode: 'ZA',
      city: 'Cape Town',
      isp: 'Utopia Mobile',
      locationStatus: 'found',
      locationSource: 'DB-IP Lite 2026-12',
      riskPoints: 0,
    });
    const loaded = await loadInvestigationInput(runtime, tx, 'tenant-1', 'case-1');
    const report = await new BuiltinDeviceIpAdapter().analyze({
      ...loaded!.input.deviceIpInput!,
      documentCountry: 'ZA',
    });
    expect(report).toMatchObject({
      countryCode: 'ZA',
      city: 'Cape Town',
      isp: 'Utopia Mobile',
      locationStatus: 'found',
      locationSource: 'DB-IP Lite 2026-12',
    });
    expect(report.distanceToDocumentKm).not.toBeNull();
  });
});
