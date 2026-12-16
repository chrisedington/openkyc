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

describe('investigation input', () => {
  it('keeps a saved duplicate device signal when the worker reloads a case', async () => {
    const rows = new Map<unknown, unknown[]>([
      [cases, [{ state: 'investigating', subjectId: 'subject-1', subjectType: 'person', tags: [] }]],
      [subjects, [{ encryptedProfile: 'profile' }]],
      [tenantKeys, [{ wrappedDek: 'wrapped' }]],
      [evidence, []],
      [livenessSessions, []],
      [questionnaireResponses, []],
      [
        deviceIpReports,
        [
          {
            ipAddress: '198.51.100.20',
            fingerprintHash: 'fixture-fingerprint',
            report: {
              userAgent: 'Mozilla/5.0',
              duplicateFingerprintCaseIds: ['other-case'],
            },
          },
        ],
      ],
    ]);
    const tx = {
      select: () => ({
        from: (table: unknown) => ({
          where: () => ({
            limit: async () => rows.get(table) ?? [],
            orderBy: async () => rows.get(table) ?? [],
          }),
        }),
      }),
    } as unknown as TenantTx;
    const runtime = {
      crypto: {
        unwrapDek: () => Buffer.alloc(32),
        decryptJson: () => ({ name: 'Alex Example' }),
      },
    } as unknown as DbRuntime;

    const loaded = await loadInvestigationInput(runtime, tx, 'tenant-1', 'case-1');
    expect(loaded).not.toBeNull();
    const report = await new BuiltinDeviceIpAdapter().analyze(loaded!.input.deviceIpInput!);
    expect(report.riskPoints).toBe(18);
    expect(report.warnings).toContain('Device fingerprint seen on 1 other case(s) in this tenant.');
  });
});
