import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import {
  applicantTimer,
  appUrl,
  compileWorkflowToPolicySnapshot,
  CreateCaseSchema,
  generateOpaqueToken,
  hashSecret,
  newReferenceCode,
  STARTER_KYB_WORKFLOW,
  STARTER_KYC_WORKFLOW,
  unpublishedPolicy,
} from '@openkyc/core';
import {
  appendAuditEvent,
  cases,
  getOrCreateTenantDek,
  policies,
  scheduleCaseTimer,
  subjects,
  withTenant,
  workflows,
  type DbRuntime,
} from '@openkyc/db';
import type { ServerConfig } from './config.ts';
import { newestVersion, withNewestQuestionnaires, type VersionPick } from './config-versions.ts';
import { userIdOf, type AuthContext } from './middleware.ts';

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

const pickOf = (id: string | undefined, subjectType: string): VersionPick => (id ? { id } : { subjectType });

// Reference codes are random; a collision is rare but possible, so the insert tries a few.
const REFERENCE_ATTEMPTS = 5;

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
    // A named flow or policy is any of its versions: the case gets the newest.
    const wfRow = await newestVersion(tx, workflows, tenantId, pickOf(data.workflowId, data.subjectType));
    if (data.workflowId && !wfRow) return { ok: false as const, notFound: 'workflow' as const };
    if (wfRow && wfRow.subjectType !== data.subjectType)
      return { ok: false as const, notFound: 'workflow' as const };
    const policyId = data.policyId ?? wfRow?.policyId ?? undefined;
    const polRow = await newestVersion(tx, policies, tenantId, pickOf(policyId, data.subjectType));
    if (data.policyId && !polRow) return { ok: false as const, notFound: 'policy' as const };
    if (polRow && polRow.subjectType !== data.subjectType)
      return { ok: false as const, notFound: 'policy' as const };

    const isBusiness = data.subjectType === 'business';
    const workflowDef = wfRow
      ? await withNewestQuestionnaires(tx, tenantId, wfRow.definition)
      : isBusiness
        ? STARTER_KYB_WORKFLOW
        : STARTER_KYC_WORKFLOW;
    const basePolicy = polRow?.config ?? unpublishedPolicy(data.subjectType);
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

    const now = new Date();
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
          createdAt: now,
          updatedAt: now,
          policyId: polRow?.id ?? null,
          policySnapshot: compiledPolicy,
          workflowId: wfRow?.id ?? null,
          workflowSnapshot: workflowDef,
          applicantTokenHash: hashSecret(applicantToken),
          returnUrl: data.returnUrl ?? null,
          metadata: data.metadata,
        })
        .onConflictDoNothing({ target: [cases.tenantId, cases.referenceCode] })
        .returning({ id: cases.id });
      if (inserted.length > 0) referenceCode = candidate;
    }
    if (!referenceCode) throw new Error('Could not allocate a unique case reference.');

    await scheduleCaseTimer(tx, tenantId, caseId, applicantTimer(now, compiledPolicy), now);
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
