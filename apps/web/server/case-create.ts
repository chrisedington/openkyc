import { randomUUID } from 'node:crypto';
import { and, eq } from 'drizzle-orm';
import { z } from 'zod';
import {
  appUrl,
  BusinessProfileSchema,
  CaseMetadataSchema,
  compileWorkflowToPolicySnapshot,
  DEFAULT_KYB_POLICY,
  DEFAULT_KYC_POLICY,
  generateOpaqueToken,
  hashSecret,
  newReferenceCode,
  PersonProfileSchema,
  ReturnUrlSchema,
  STARTER_KYB_WORKFLOW,
  STARTER_KYC_WORKFLOW,
} from '@openkyc/core';
import {
  appendAuditEvent,
  cases,
  getOrCreateTenantDek,
  policies,
  subjects,
  withTenant,
  workflows,
  type DbRuntime,
  type TenantTx,
} from '@openkyc/db';
import type { ServerConfig } from './config.ts';
import { userIdOf, type AuthContext } from './middleware.ts';

export const CreateCaseSchema = z
  .object({
    subjectType: z.enum(['person', 'business']),
    workflowId: z.string().optional(),
    policyId: z.string().optional(),
    person: PersonProfileSchema.optional(),
    business: BusinessProfileSchema.optional(),
    /** The business's own ID for this applicant, for finding the case again. */
    externalRef: z.string().min(1).max(120).optional(),
    returnUrl: ReturnUrlSchema.optional(),
    metadata: CaseMetadataSchema.default({}),
    monitoringEnabled: z.boolean().default(false),
  })
  .refine((data) => data.subjectType !== 'person' || data.person, {
    path: ['person'],
    message: 'Person profile required for KYC case.',
  })
  .refine((data) => data.subjectType !== 'business' || data.business, {
    path: ['business'],
    message: 'Business profile required for KYB case.',
  });
export type CreateCaseInput = z.infer<typeof CreateCaseSchema>;

export type CreateCaseResult =
  | {
      ok: true;
      id: string;
      referenceCode: string;
      subjectId: string;
      applicantToken: string;
      applicantUrl: string;
    }
  | { ok: false; notFound: 'workflow' | 'policy' };

// Reference codes are random; a collision is rare but possible, so the insert tries a few.
const REFERENCE_ATTEMPTS = 5;

async function findWorkflow(tx: TenantTx, tenantId: string, data: CreateCaseInput) {
  const where = data.workflowId
    ? and(eq(workflows.id, data.workflowId), eq(workflows.tenantId, tenantId))
    : and(
        eq(workflows.tenantId, tenantId),
        eq(workflows.subjectType, data.subjectType),
        eq(workflows.active, true),
      );
  const [row] = await tx.select().from(workflows).where(where).limit(1);
  return row;
}

async function findPolicy(
  tx: TenantTx,
  tenantId: string,
  data: CreateCaseInput,
  workflowPolicyId: string | null,
) {
  const id = data.policyId ?? workflowPolicyId;
  const where = id
    ? and(eq(policies.id, id), eq(policies.tenantId, tenantId))
    : and(eq(policies.tenantId, tenantId), eq(policies.subjectType, data.subjectType));
  const [row] = await tx.select().from(policies).where(where).limit(1);
  return row;
}

/** Opens a case waiting for the applicant, and returns the one-time link to send them. */
export async function createCase(
  runtime: DbRuntime,
  config: ServerConfig,
  authCtx: AuthContext,
  data: CreateCaseInput,
): Promise<CreateCaseResult> {
  const tenantId = authCtx.tenantId;
  const applicantToken = generateOpaqueToken(24);

  const created = await withTenant(runtime.db, tenantId, async (tx) => {
    const wfRow = await findWorkflow(tx, tenantId, data);
    if (data.workflowId && !wfRow) return { ok: false as const, notFound: 'workflow' as const };
    const polRow = await findPolicy(tx, tenantId, data, wfRow?.policyId ?? null);
    if (data.policyId && !polRow) return { ok: false as const, notFound: 'policy' as const };

    const isBusiness = data.subjectType === 'business';
    const workflowDef = wfRow?.definition ?? (isBusiness ? STARTER_KYB_WORKFLOW : STARTER_KYC_WORKFLOW);
    const basePolicy = polRow?.config ?? (isBusiness ? DEFAULT_KYB_POLICY : DEFAULT_KYC_POLICY);
    const compiledPolicy = compileWorkflowToPolicySnapshot(workflowDef, basePolicy);

    const dek = await getOrCreateTenantDek(tx, runtime.crypto, tenantId);
    const subjectId = `sub_${randomUUID().slice(0, 12)}`;
    const caseId = `case_${randomUUID().slice(0, 12)}`;
    const business = isBusiness ? data.business : undefined;
    const person = isBusiness ? undefined : data.person;
    const profile = business ?? person;
    // The schema requires the profile that matches the subject type.
    if (!profile) throw new Error('Case profile missing after validation.');

    await tx.insert(subjects).values({
      id: subjectId,
      tenantId,
      kind: data.subjectType,
      displayName: business ? business.legalName : (person?.fullName ?? ''),
      jurisdiction: business
        ? business.jurisdiction
        : (person?.nationality ?? person?.address?.country ?? null),
      registrationNumber: business?.registrationNumber ?? null,
      lei: business?.lei ?? null,
      encryptedProfile: runtime.crypto.encryptJson(dek, tenantId, profile),
      externalRef: data.externalRef ?? null,
    });

    let referenceCode: string | undefined;
    for (let attempt = 0; attempt < REFERENCE_ATTEMPTS && !referenceCode; attempt += 1) {
      const candidate = newReferenceCode(data.subjectType);
      const inserted = await tx
        .insert(cases)
        .values({
          id: caseId,
          tenantId,
          referenceCode: candidate,
          subjectId,
          subjectType: data.subjectType,
          state: 'awaiting_applicant',
          policyId: polRow?.id ?? null,
          policySnapshot: compiledPolicy,
          workflowId: wfRow?.id ?? null,
          workflowSnapshot: workflowDef,
          applicantTokenHash: hashSecret(applicantToken),
          returnUrl: data.returnUrl ?? null,
          metadata: data.metadata,
          monitoringEnabled: data.monitoringEnabled,
        })
        .onConflictDoNothing({ target: [cases.tenantId, cases.referenceCode] })
        .returning({ id: cases.id });
      if (inserted.length > 0) referenceCode = candidate;
    }
    if (!referenceCode) throw new Error('Could not allocate a unique case reference.');

    await appendAuditEvent(tx, {
      tenantId,
      caseId,
      action: 'case.created',
      actorKind: authCtx.authType === 'api_key' ? 'api' : 'operator',
      actorUserId: userIdOf(authCtx),
      newState: 'awaiting_applicant',
      metadata: {
        referenceCode,
        subjectType: data.subjectType,
        policySlug: compiledPolicy.slug,
        policyVersion: compiledPolicy.version,
      },
    });

    return { ok: true as const, id: caseId, referenceCode, subjectId };
  });

  if (!created.ok) return created;
  return {
    ...created,
    applicantToken,
    applicantUrl: appUrl(`/verify/${applicantToken}`, config.appUrl),
  };
}
