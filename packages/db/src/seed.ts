import {
  DEFAULT_KYB_POLICY,
  DEFAULT_KYC_POLICY,
  hashSecret,
  normalizeEntityName,
  STARTER_KYB_QUESTIONNAIRE,
  STARTER_KYB_WORKFLOW,
  STARTER_KYC_QUESTIONNAIRE,
  STARTER_KYC_WORKFLOW,
} from '@openkyc/core';
import { createDb, getOrCreateTenantDek, withTenant } from './client.ts';
import { runMigrations } from './migrations.ts';
import * as schema from './schema.ts';
import { seedSampleCaseDetails } from './seed-cases.ts';

export async function seedDemoData(connectionString?: string): Promise<void> {
  const env = process.env['APP_ENV'] ?? process.env['NODE_ENV'] ?? 'development';
  if (env === 'production' || env === 'prod') {
    throw new Error('Refusing to run demo seeder in production.');
  }

  const runtime = createDb(connectionString);
  try {
    await runMigrations(runtime.pool);

    const tenantId = 'org_acme_pay';
    const mayaId = 'usr_maya_osei';
    const jonasId = 'usr_jonas_lind';

    await runtime.db
      .insert(schema.organizations)
      .values({
        id: tenantId,
        name: 'Acme Pay',
        slug: 'acme-pay',
        brandColor: '#0E7A6D',
        plan: 'self_hosted',
      })
      .onConflictDoNothing();

    await runtime.db
      .insert(schema.users)
      .values([
        {
          id: mayaId,
          name: 'Maya Osei',
          email: 'maya@example.com',
          emailVerified: true,
          isPlatformAdmin: true,
        },
        {
          id: jonasId,
          name: 'Jonas Lind',
          email: 'jonas@example.com',
          emailVerified: true,
          isPlatformAdmin: false,
        },
      ])
      .onConflictDoNothing();

    await runtime.db
      .insert(schema.members)
      .values([
        { id: 'mem_maya', organizationId: tenantId, userId: mayaId, role: 'owner' },
        { id: 'mem_jonas', organizationId: tenantId, userId: jonasId, role: 'senior_reviewer' },
      ])
      .onConflictDoNothing();

    // Fictional specimen sanctions entries for offline development & evaluation
    await runtime.db
      .insert(schema.sanctionsEntries)
      .values([
        {
          tenantId,
          id: 'sanc_specimen_1',
          sourceList: 'SPECIMEN_CONSOLIDATED',
          category: 'sanctions',
          entityType: 'person',
          primaryName: 'Daniel Reyes Mora',
          normalizedName: normalizeEntityName('Daniel Reyes Mora'),
          aliases: ['D. Reyes Mora', 'Daniel Mora'],
          birthYear: 1961,
          nationality: 'VE',
          programs: ['SPECIMEN-FIN-2024'],
          sourceUrl: 'https://openkyc.dev/docs/fixtures',
        },
        {
          tenantId,
          id: 'sanc_specimen_2',
          sourceList: 'SPECIMEN_PEP',
          category: 'pep',
          entityType: 'person',
          primaryName: 'Viktor Kovalenko',
          normalizedName: normalizeEntityName('Viktor Kovalenko'),
          aliases: ['V. Kovalenko'],
          birthYear: 1968,
          nationality: 'XX',
          programs: ['PEP-LEVEL-1'],
          sourceUrl: 'https://openkyc.dev/docs/fixtures',
        },
      ])
      .onConflictDoNothing();

    await withTenant(runtime.db, tenantId, async (tx) => {
      const dek = await getOrCreateTenantDek(tx, runtime.crypto, tenantId);
      const now = new Date();

      await tx
        .insert(schema.policies)
        .values([
          {
            id: DEFAULT_KYC_POLICY.id,
            tenantId,
            slug: DEFAULT_KYC_POLICY.slug,
            version: 1,
            name: DEFAULT_KYC_POLICY.name,
            subjectType: 'person',
            status: 'active',
            config: DEFAULT_KYC_POLICY,
            createdByUserId: mayaId,
            publishedAt: now,
          },
          {
            id: DEFAULT_KYB_POLICY.id,
            tenantId,
            slug: DEFAULT_KYB_POLICY.slug,
            version: 1,
            name: DEFAULT_KYB_POLICY.name,
            subjectType: 'business',
            status: 'active',
            config: DEFAULT_KYB_POLICY,
            createdByUserId: mayaId,
            publishedAt: now,
          },
        ])
        .onConflictDoNothing();

      await tx
        .insert(schema.questionnaires)
        .values([
          {
            id: STARTER_KYC_QUESTIONNAIRE.id,
            tenantId,
            slug: STARTER_KYC_QUESTIONNAIRE.slug,
            version: 1,
            name: STARTER_KYC_QUESTIONNAIRE.name,
            subjectType: 'person',
            definition: STARTER_KYC_QUESTIONNAIRE,
          },
          {
            id: STARTER_KYB_QUESTIONNAIRE.id,
            tenantId,
            slug: STARTER_KYB_QUESTIONNAIRE.slug,
            version: 1,
            name: STARTER_KYB_QUESTIONNAIRE.name,
            subjectType: 'business',
            definition: STARTER_KYB_QUESTIONNAIRE,
          },
        ])
        .onConflictDoNothing();

      await tx
        .insert(schema.workflows)
        .values([
          {
            id: STARTER_KYC_WORKFLOW.id,
            tenantId,
            slug: STARTER_KYC_WORKFLOW.slug,
            version: 1,
            name: STARTER_KYC_WORKFLOW.name,
            subjectType: 'person',
            mode: 'simple',
            policyId: DEFAULT_KYC_POLICY.id,
            definition: STARTER_KYC_WORKFLOW,
            active: true,
          },
          {
            id: STARTER_KYB_WORKFLOW.id,
            tenantId,
            slug: STARTER_KYB_WORKFLOW.slug,
            version: 1,
            name: STARTER_KYB_WORKFLOW.name,
            subjectType: 'business',
            mode: 'advanced',
            policyId: DEFAULT_KYB_POLICY.id,
            definition: STARTER_KYB_WORKFLOW,
            active: true,
          },
        ])
        .onConflictDoNothing();

      // Fictional showcase KYB case: Kestrelmoor Trading Ltd
      const kybSubjectId = 'sub_kestrelmoor';
      const kybCaseId = 'case_kyb_2041';
      await tx
        .insert(schema.subjects)
        .values({
          id: kybSubjectId,
          tenantId,
          kind: 'business',
          displayName: 'Kestrelmoor Trading Ltd',
          jurisdiction: 'GB',
          registrationNumber: '99481736',
          encryptedProfile: runtime.crypto.encryptJson(dek, tenantId, {
            legalName: 'Kestrelmoor Trading Ltd',
            registrationNumber: '99481736',
            jurisdiction: 'GB',
            website: 'https://kestrelmoor.example.com',
            declaredActivity:
              'Wholesale logistics and B2B industrial equipment distribution across GB and NL.',
            registeredAddress: '14 Coppergate Lane, Manchester, M1 2AB, GB',
            incorporationDate: '2015-03-02',
            contactEmail: 'ops@example.com',
          }),
        })
        .onConflictDoNothing();

      await tx
        .insert(schema.cases)
        .values({
          id: kybCaseId,
          tenantId,
          referenceCode: 'KYB-2041',
          subjectId: kybSubjectId,
          subjectType: 'business',
          state: 'ready_for_review',
          riskLevel: 'medium',
          riskScore: 34,
          policyId: DEFAULT_KYB_POLICY.id,
          policySnapshot: DEFAULT_KYB_POLICY,
          workflowId: STARTER_KYB_WORKFLOW.id,
          workflowSnapshot: STARTER_KYB_WORKFLOW,
          applicantTokenHash: hashSecret('demo-kyb-2041-token'),
          monitoringEnabled: true,
          lastScreenedAt: now,
        })
        .onConflictDoNothing();

      await tx
        .insert(schema.evidence)
        .values([
          {
            id: 'ev_2041_1',
            tenantId,
            caseId: kybCaseId,
            citationNumber: 1,
            kind: 'registry_record',
            title: 'Company registry profile',
            source: 'GB registry adapter',
            metadata: { sample: true },
          },
          {
            id: 'ev_2041_2',
            tenantId,
            caseId: kybCaseId,
            citationNumber: 2,
            kind: 'corporate_document',
            title: 'certificate-of-incorporation.pdf',
            source: 'Uploaded by applicant',
            metadata: { sample: true },
          },
          {
            id: 'ev_2041_3',
            tenantId,
            caseId: kybCaseId,
            citationNumber: 3,
            kind: 'registry_record',
            title: 'Register of significant control',
            source: 'GB registry adapter',
            metadata: { sample: true },
          },
          {
            id: 'ev_2041_4',
            tenantId,
            caseId: kybCaseId,
            citationNumber: 4,
            kind: 'registry_record',
            title: 'Vossmeer Holdings B.V. extract',
            source: 'NL registry adapter',
            metadata: { sample: true },
          },
          {
            id: 'ev_2041_5',
            tenantId,
            caseId: kybCaseId,
            citationNumber: 5,
            kind: 'screening_result',
            title: 'Screening result #8812',
            source: 'Local sanctions index',
            metadata: { sample: true },
          },
          {
            id: 'ev_2041_6',
            tenantId,
            caseId: kybCaseId,
            citationNumber: 6,
            kind: 'media_result',
            title: 'Adverse media search',
            source: 'GDELT global news adapter',
            metadata: { sample: true },
          },
        ])
        .onConflictDoNothing();

      await seedSampleCaseDetails(tx, runtime, dek, { tenantId, kybCaseId, mayaId, now });
    });
  } finally {
    await runtime.close();
  }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  seedDemoData()
    .then(() => console.log('seed: fictional demo data ready.'))
    .catch((err) => {
      console.error('seed: failed', err);
      process.exit(1);
    });
}
