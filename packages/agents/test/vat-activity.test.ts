import { describe, expect, it } from 'vitest';
import { EuViesVatAdapter } from '@openkyc/adapters';
import { DEFAULT_KYB_POLICY, STARTER_KYB_WORKFLOW } from '@openkyc/core';
import { runCaseInvestigation } from '../src/index.ts';
import { agentAdapters } from './agent-adapters.ts';
import { codesOf } from './reason-code-assertions.ts';

function investigate(vatResponse: Record<string, unknown>) {
  const vat = new EuViesVatAdapter({ fetchImpl: async () => Response.json(vatResponse) });
  return runCaseInvestigation(
    {
      caseId: 'case_vat',
      tenantId: 'org_vat',
      subjectType: 'business',
      business: {
        legalName: 'Specimen Trading BV',
        jurisdiction: 'NL',
        vatNumber: 'NL804129100B01',
        website: 'https://trading.example',
        declaredActivity: 'Wholesale logistics and industrial equipment distribution',
      },
      websiteHtmlOverride: 'A darknet marketplace for rare stamps.',
      documents: [],
      policy: DEFAULT_KYB_POLICY,
      workflow: STARTER_KYB_WORKFLOW,
      now: new Date('2026-12-14T00:00:00Z'),
    },
    agentAdapters({ registries: [vat] }),
  );
}

describe('VAT results without a company name', () => {
  it('still checks the applicant website without attributing registry ownership', async () => {
    const { checks } = await investigate({ isValid: true, name: '---' });
    expect(codesOf(checks, 'company_registry')).toEqual(['COMPANY_NAME_NOT_RETURNED']);
    expect(checks.some((check) => check.kind === 'directors' || check.kind === 'ownership_ubo')).toBe(false);
    expect(codesOf(checks, 'business_activity')).toContain('PROHIBITED_ACTIVITY_SUSPECTED');
  });

  it('keeps a negative VAT result as a failed check', async () => {
    const { checks } = await investigate({ isValid: false });
    expect(checks.find((check) => check.kind === 'company_registry')).toMatchObject({
      status: 'failed',
      reasonCodes: ['COMPANY_NOT_ACTIVE'],
      riskPoints: 35,
    });
    expect(codesOf(checks, 'business_activity')).toContain('PROHIBITED_ACTIVITY_SUSPECTED');
  });

  it('distinguishes a missing verdict from an explicit negative', async () => {
    const { checks } = await investigate({});
    expect(codesOf(checks, 'company_registry')).toEqual(['PROVIDER_UNREACHABLE']);
  });
});
