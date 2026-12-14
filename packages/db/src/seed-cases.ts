import { DEFAULT_KYC_POLICY, hashSecret, ICAO_SPECIMEN_MRZ_TD3, STARTER_KYC_WORKFLOW } from '@openkyc/core';
import type { DbRuntime, TenantTx } from './client.ts';
import * as schema from './schema.ts';
import { appendAuditEvent } from './transitions.ts';

export async function seedSampleCaseDetails(
  tx: TenantTx,
  runtime: DbRuntime,
  dek: Buffer,
  opts: { tenantId: string; kybCaseId: string; mayaId: string; now: Date },
): Promise<void> {
  const { tenantId, kybCaseId, mayaId, now } = opts;

  await tx
    .insert(schema.ownershipNodes)
    .values([
      {
        id: 'own_2041_root',
        tenantId,
        caseId: kybCaseId,
        parentId: null,
        name: 'Kestrelmoor Trading Ltd',
        kind: 'company',
        jurisdiction: 'GB',
        registrationNumber: '99481736',
        ownershipPercent: 100,
        controlRoles: ['applicant'],
        isUbo: false,
        screened: true,
        sourceEvidenceId: 'ev_2041_1',
      },
      {
        id: 'own_2041_amara',
        tenantId,
        caseId: kybCaseId,
        parentId: 'own_2041_root',
        name: 'Amara Okafor',
        kind: 'person',
        jurisdiction: 'GB',
        ownershipPercent: 52,
        controlRoles: ['director', 'ubo'],
        isUbo: true,
        screened: true,
        sourceEvidenceId: 'ev_2041_3',
      },
      {
        id: 'own_2041_vossmeer',
        tenantId,
        caseId: kybCaseId,
        parentId: 'own_2041_root',
        name: 'Vossmeer Holdings B.V.',
        kind: 'company',
        jurisdiction: 'NL',
        registrationNumber: 'KVK-80412910',
        ownershipPercent: 30,
        controlRoles: ['holding_company'],
        isUbo: false,
        screened: true,
        sourceEvidenceId: 'ev_2041_4',
      },
      {
        id: 'own_2041_lotte',
        tenantId,
        caseId: kybCaseId,
        parentId: 'own_2041_vossmeer',
        name: 'Lotte de Vries',
        kind: 'person',
        jurisdiction: 'NL',
        ownershipPercent: 30,
        controlRoles: ['ubo'],
        isUbo: true,
        screened: true,
        sourceEvidenceId: 'ev_2041_4',
      },
    ])
    .onConflictDoNothing();

  await tx
    .insert(schema.checks)
    .values([
      {
        id: 'chk_2041_1',
        tenantId,
        caseId: kybCaseId,
        kind: 'company_registry',
        label: 'Registry match',
        status: 'passed',
        detail: 'Active, incorporated 2 Mar 2015',
        evidenceIds: ['ev_2041_1'],
        riskPoints: 0,
      },
      {
        id: 'chk_2041_2',
        tenantId,
        caseId: kybCaseId,
        kind: 'directors',
        label: 'Directors',
        status: 'passed',
        detail: '3 of 3 identified',
        evidenceIds: ['ev_2041_1', 'ev_2041_3'],
        riskPoints: 0,
      },
      {
        id: 'chk_2041_3',
        tenantId,
        caseId: kybCaseId,
        kind: 'ownership_ubo',
        label: 'Beneficial owners',
        status: 'passed',
        detail: '2 people over 25%',
        evidenceIds: ['ev_2041_3', 'ev_2041_4'],
        riskPoints: 0,
      },
      {
        id: 'chk_2041_4',
        tenantId,
        caseId: kybCaseId,
        kind: 'sanctions_pep',
        label: 'Sanctions and PEP',
        status: 'review',
        detail: '1 possible match',
        evidenceIds: ['ev_2041_5'],
        riskPoints: 20,
      },
      {
        id: 'chk_2041_5',
        tenantId,
        caseId: kybCaseId,
        kind: 'adverse_media',
        label: 'Adverse media',
        status: 'passed',
        detail: 'Nothing relevant in 24 months',
        evidenceIds: ['ev_2041_6'],
        riskPoints: 0,
      },
      {
        id: 'chk_2041_6',
        tenantId,
        caseId: kybCaseId,
        kind: 'corporate_documents',
        label: 'Documents',
        status: 'passed',
        detail: 'Certificate matches registry',
        evidenceIds: ['ev_2041_2'],
        riskPoints: 0,
      },
    ])
    .onConflictDoNothing();

  await tx
    .insert(schema.screeningMatches)
    .values({
      id: 'sm_2041_1',
      tenantId,
      caseId: kybCaseId,
      subjectName: 'Daniel Reyes',
      subjectBirthYear: 1979,
      subjectNationality: 'ES',
      subjectRole: 'Director',
      listName: 'SPECIMEN_CONSOLIDATED',
      listCategory: 'sanctions',
      matchedName: 'Daniel Reyes Mora',
      matchedBirthYear: 1961,
      matchedNationality: 'VE',
      matchScore: 0.91,
      riskScore: 0.35,
      jevFalsePositiveProb: 0.93,
      status: 'pending',
      evidenceId: 'ev_2041_5',
      sourceUrl: 'https://openkyc.dev/docs/fixtures',
    })
    .onConflictDoNothing();

  await tx
    .insert(schema.agentRuns)
    .values({
      id: 'run_2041_1',
      tenantId,
      caseId: kybCaseId,
      status: 'completed',
      modelId: 'deterministic-kyb-v1',
      decisionModelId: 'jev-system-one-v1',
      promptVersion: 'kyb-agent-1.0',
      toolCallCount: 6,
      durationMs: 2420,
      completedAt: now,
    })
    .onConflictDoNothing();

  await tx
    .insert(schema.recommendations)
    .values({
      id: 'rec_2041_1',
      tenantId,
      caseId: kybCaseId,
      runId: 'run_2041_1',
      payload: {
        proposedAction: 'approve',
        headline: 'Approve, with the sanctions hit confirmed as a false positive',
        riskLevel: 'medium',
        riskScore: 34,
        claims: [
          {
            text: 'Registry, certificate and directors agree.',
            evidenceIds: ['ev_2041_1', 'ev_2041_2'],
            tone: 'positive',
          },
          {
            text: 'Two beneficial owners over 25%, both identified and screened.',
            evidenceIds: ['ev_2041_3', 'ev_2041_4'],
            tone: 'positive',
          },
          {
            text: 'One possible sanctions match on director D. Reyes: birth year (1979 vs 1961) and nationality differ.',
            evidenceIds: ['ev_2041_5'],
            tone: 'warning',
          },
        ],
        policyNotes: ['Your policy requires a person to confirm any sanctions hit.'],
        modelId: 'deterministic-kyb-v1',
        promptVersion: 'kyb-agent-1.0',
      },
      rejectedClaimCount: 0,
    })
    .onConflictDoNothing();

  await tx
    .insert(schema.deviceIpReports)
    .values({
      id: 'dev_2041_1',
      tenantId,
      caseId: kybCaseId,
      ipAddress: '198.51.100.24',
      fingerprintHash: 'fp_kestrelmoor_demo_1',
      isVpnOrTor: false,
      isDataCenter: false,
      riskPoints: 0,
      report: {
        ipAddress: '198.51.100.24',
        userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Chrome/130.0.0.0 Safari/537.36',
        browser: 'Chrome',
        os: 'macOS',
        deviceType: 'desktop',
        fingerprintHash: 'fp_kestrelmoor_demo_1',
        timezone: 'Europe/London',
        language: 'en-GB',
        countryCode: 'GB',
        region: 'England',
        city: 'Manchester',
        latitude: 53.48,
        longitude: -2.24,
        isp: 'Example Business Fibre',
        isPrivateIp: false,
        isVpnOrTor: false,
        isDataCenter: false,
        isEmulatorOrHeadless: false,
        distanceToDocumentKm: 0,
        distanceToAddressKm: 3,
        duplicateFingerprintCaseIds: [],
        duplicateIpCaseIds: [],
        riskPoints: 0,
        warnings: [],
        capturedAt: now.toISOString(),
      },
    })
    .onConflictDoNothing();

  const kycSubjectId = 'sub_eriksson';
  const kycCaseId = 'case_kyc_1001';
  await tx
    .insert(schema.subjects)
    .values({
      id: kycSubjectId,
      tenantId,
      kind: 'person',
      displayName: 'Anna Maria Eriksson',
      jurisdiction: 'UTO',
      encryptedProfile: runtime.crypto.encryptJson(dek, tenantId, {
        fullName: 'Anna Maria Eriksson',
        dateOfBirth: '1974-08-12',
        nationality: 'UTO',
        email: 'anna.eriksson@example.com',
        specimenMrz: [...ICAO_SPECIMEN_MRZ_TD3],
      }),
    })
    .onConflictDoNothing();

  await tx
    .insert(schema.cases)
    .values({
      id: kycCaseId,
      tenantId,
      referenceCode: 'KYC-1001',
      subjectId: kycSubjectId,
      subjectType: 'person',
      state: 'awaiting_applicant',
      riskLevel: 'low',
      riskScore: 0,
      policyId: DEFAULT_KYC_POLICY.id,
      policySnapshot: DEFAULT_KYC_POLICY,
      workflowId: STARTER_KYC_WORKFLOW.id,
      workflowSnapshot: STARTER_KYC_WORKFLOW,
      applicantTokenHash: hashSecret('demo-kyc-1001-token'),
    })
    .onConflictDoNothing();

  const existingAudit = await tx.select({ id: schema.auditEvents.id }).from(schema.auditEvents).limit(1);
  if (existingAudit.length === 0) {
    await appendAuditEvent(tx, {
      tenantId,
      caseId: kybCaseId,
      action: 'case.seeded',
      actorKind: 'operator',
      actorUserId: mayaId,
      newState: 'ready_for_review',
      reason: 'Development showcase case created with fictional data.',
      now,
    });
  }
}
