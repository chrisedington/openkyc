import { randomUUID } from 'node:crypto';
import {
  DEFAULT_KYB_POLICY,
  DEFAULT_KYC_POLICY,
  STARTER_KYB_QUESTIONNAIRE,
  STARTER_KYB_WORKFLOW,
  STARTER_KYC_QUESTIONNAIRE,
  STARTER_KYC_WORKFLOW,
  type DeploymentMode,
} from '@openkyc/core';
import { and, count, eq, sql } from 'drizzle-orm';
import {
  getOrCreateTenantDek,
  members,
  organizations,
  policies,
  questionnaires,
  sessions,
  withTenant,
  workflows,
  type DbRuntime,
  type EnvelopeCrypto,
  type TenantTx,
} from '@openkyc/db';

/**
 * Provisions a new tenant's wrapped DEK and starter policies, questionnaires, and workflows.
 */
export async function provisionTenantDefaults(
  runtime: DbRuntime,
  tenantId: string,
  ownerUserId: string,
): Promise<void> {
  await withTenant(runtime.db, tenantId, (tx) =>
    provisionDefaultsIn(tx, runtime.crypto, tenantId, ownerUserId),
  );
}

/** The starter setup, inside a transaction the caller owns, so it lands with the workspace or not at all. */
async function provisionDefaultsIn(
  tx: TenantTx,
  crypto: EnvelopeCrypto,
  tenantId: string,
  ownerUserId: string,
): Promise<void> {
  await getOrCreateTenantDek(tx, crypto, tenantId);
  const now = new Date();

  const kycPolicyId = `pol_${randomUUID().slice(0, 10)}`;
  const kybPolicyId = `pol_${randomUUID().slice(0, 10)}`;
  const kycQId = `q_${randomUUID().slice(0, 10)}`;
  const kybQId = `q_${randomUUID().slice(0, 10)}`;

  await tx
    .insert(policies)
    .values([
      {
        id: kycPolicyId,
        tenantId,
        slug: DEFAULT_KYC_POLICY.slug,
        version: 1,
        name: DEFAULT_KYC_POLICY.name,
        subjectType: 'person',
        config: { ...DEFAULT_KYC_POLICY, id: kycPolicyId },
        createdByUserId: ownerUserId,
        publishedAt: now,
      },
      {
        id: kybPolicyId,
        tenantId,
        slug: DEFAULT_KYB_POLICY.slug,
        version: 1,
        name: DEFAULT_KYB_POLICY.name,
        subjectType: 'business',
        config: { ...DEFAULT_KYB_POLICY, id: kybPolicyId },
        createdByUserId: ownerUserId,
        publishedAt: now,
      },
    ])
    .onConflictDoNothing();

  await tx
    .insert(questionnaires)
    .values([
      {
        id: kycQId,
        tenantId,
        slug: STARTER_KYC_QUESTIONNAIRE.slug,
        version: 1,
        name: STARTER_KYC_QUESTIONNAIRE.name,
        subjectType: 'person',
        definition: { ...STARTER_KYC_QUESTIONNAIRE, id: kycQId },
      },
      {
        id: kybQId,
        tenantId,
        slug: STARTER_KYB_QUESTIONNAIRE.slug,
        version: 1,
        name: STARTER_KYB_QUESTIONNAIRE.name,
        subjectType: 'business',
        definition: { ...STARTER_KYB_QUESTIONNAIRE, id: kybQId },
      },
    ])
    .onConflictDoNothing();

  await tx
    .insert(workflows)
    .values([
      {
        id: `wf_${randomUUID().slice(0, 10)}`,
        tenantId,
        slug: STARTER_KYC_WORKFLOW.slug,
        version: 1,
        name: STARTER_KYC_WORKFLOW.name,
        subjectType: 'person',
        mode: 'simple',
        policyId: kycPolicyId,
        definition: {
          ...STARTER_KYC_WORKFLOW,
          id: `wf_${randomUUID().slice(0, 10)}`,
          policyId: kycPolicyId,
          steps: STARTER_KYC_WORKFLOW.steps.map((s) =>
            s.kind === 'questionnaire' ? { ...s, questionnaireId: kycQId } : s,
          ),
        },
      },
      {
        id: `wf_${randomUUID().slice(0, 10)}`,
        tenantId,
        slug: STARTER_KYB_WORKFLOW.slug,
        version: 1,
        name: STARTER_KYB_WORKFLOW.name,
        subjectType: 'business',
        mode: 'advanced',
        policyId: kybPolicyId,
        definition: {
          ...STARTER_KYB_WORKFLOW,
          id: `wf_${randomUUID().slice(0, 10)}`,
          policyId: kybPolicyId,
          steps: STARTER_KYB_WORKFLOW.steps.map((s) =>
            s.kind === 'questionnaire' ? { ...s, questionnaireId: kybQId } : s,
          ),
        },
      },
    ])
    .onConflictDoNothing();
}

/** A new workspace's own row, before its starter setup. */
function organizationRow(id: string, input: { name: string; slug: string; plan?: string }) {
  return { id, name: input.name, slug: input.slug, brandColor: '#0E7A6D', plan: input.plan ?? 'self_hosted' };
}

export async function createTenantWithDefaults(
  runtime: DbRuntime,
  input: { name: string; slug: string; ownerUserId: string; plan?: string },
): Promise<string> {
  const id = `org_${randomUUID().slice(0, 12)}`;
  await runtime.db.insert(organizations).values(organizationRow(id, input));
  await provisionTenantDefaults(runtime, id, input.ownerUserId);
  return id;
}

/** The plan a new workspace starts on. Nothing is metered or billed by it yet. */
export function workspacePlan(mode: DeploymentMode): string {
  return mode === 'cloud' ? 'cloud_starter' : 'self_hosted';
}

/** A URL-safe slug from a workspace's name, with a random suffix so two workspaces can share a name. */
export function workspaceSlug(name: string): string {
  const base = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 48)
    .replace(/-$/, '');
  return `${base || 'workspace'}-${randomUUID().slice(0, 8)}`;
}

/** Refused because the person already owns as many workspaces as they may. */
export class WorkspaceLimitReached extends Error {
  constructor(readonly limit: number) {
    super(`Already owns ${limit} workspaces.`);
  }
}

/**
 * Creates a workspace with its starter setup, makes `ownerUserId` its owner, and opens it: in the
 * one session given, or in all of theirs when none is (a brand-new account has only one). The
 * workspace, its owner and its setup are one transaction, so a failure leaves nothing behind. With
 * `maxOwned`, that transaction first takes a lock on the person and counts what they own, so two
 * requests at once cannot both pass the limit.
 */
export async function createOwnedWorkspace(
  runtime: DbRuntime,
  input: { name: string; ownerUserId: string; plan: string; sessionId?: string; maxOwned?: number },
): Promise<string> {
  const id = `org_${randomUUID().slice(0, 12)}`;
  await runtime.db.transaction(async (tx) => {
    if (input.maxOwned !== undefined) {
      await tx.execute(
        sql`select pg_advisory_xact_lock(hashtextextended(${`workspace-owner:${input.ownerUserId}`}, 0))`,
      );
      const [owned] = await tx
        .select({ n: count() })
        .from(members)
        .where(and(eq(members.userId, input.ownerUserId), eq(members.role, 'owner')));
      if ((owned?.n ?? 0) >= input.maxOwned) throw new WorkspaceLimitReached(input.maxOwned);
    }
    await tx
      .insert(organizations)
      .values(organizationRow(id, { name: input.name, slug: workspaceSlug(input.name), plan: input.plan }));
    await tx.insert(members).values({
      id: `mem_${randomUUID().slice(0, 12)}`,
      organizationId: id,
      userId: input.ownerUserId,
      role: 'owner',
    });
    await provisionDefaultsIn(tx, runtime.crypto, id, input.ownerUserId);
  });
  await runtime.db
    .update(sessions)
    .set({ activeOrganizationId: id })
    .where(input.sessionId ? eq(sessions.id, input.sessionId) : eq(sessions.userId, input.ownerUserId));
  return id;
}
