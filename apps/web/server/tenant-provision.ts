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
import { and, eq, sql } from 'drizzle-orm';
import { z } from 'zod';
import {
  appendAuditEvent,
  getOrCreateTenantDek,
  members,
  organizations,
  policies,
  questionnaires,
  sessions,
  users,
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
function organizationRow(
  id: string,
  input: { name: string; slug: string; plan?: string; metadata?: string | null },
) {
  return {
    id,
    name: input.name,
    slug: input.slug,
    brandColor: '#0E7A6D',
    plan: input.plan ?? 'self_hosted',
    metadata: input.metadata ?? null,
  };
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

const CreationMetadata = z.object({ creationRequest: z.string() });

/** The request key a workspace was created under, kept in its metadata. */
function creationRequestOf(metadata: string | null): string | undefined {
  if (!metadata) return undefined;
  try {
    return CreationMetadata.safeParse(JSON.parse(metadata)).data?.creationRequest;
  } catch {
    return undefined;
  }
}

/**
 * Creates a workspace with its starter setup, makes `ownerUserId` its owner, and opens it: in the
 * one session given, or in all of theirs when none is (a brand-new account has only one).
 *
 * Everything is one transaction: the workspace, its owner, its setup, the owner's name, the session
 * and the `workspace.created` record. A failure leaves nothing behind, so a retry is safe. With
 * `maxOwned` or `requestKey`, the transaction first takes a lock on the person and reads what they
 * own, so two requests at once cannot both pass the limit, and a repeat of a request whose answer
 * was lost returns the workspace it created instead of making another.
 */
export async function createOwnedWorkspace(
  runtime: DbRuntime,
  input: {
    name: string;
    ownerUserId: string;
    plan: string;
    sessionId?: string;
    maxOwned?: number;
    /** Set on an account that has no name yet. */
    ownerName?: string;
    /** Sent with every try of one request. */
    requestKey?: string;
    /** Written to the new workspace's audit log as `workspace.created` by its owner. */
    auditMetadata?: Record<string, unknown>;
  },
): Promise<{ tenantId: string; created: boolean }> {
  return runtime.db.transaction(async (tx) => {
    const open = (tenantId: string) =>
      tx
        .update(sessions)
        .set({ activeOrganizationId: tenantId })
        .where(input.sessionId ? eq(sessions.id, input.sessionId) : eq(sessions.userId, input.ownerUserId));

    if (input.maxOwned !== undefined || input.requestKey !== undefined) {
      await tx.execute(
        sql`select pg_advisory_xact_lock(hashtextextended(${`workspace-owner:${input.ownerUserId}`}, 0))`,
      );
      const owned = await tx
        .select({ id: organizations.id, metadata: organizations.metadata })
        .from(members)
        .innerJoin(organizations, eq(organizations.id, members.organizationId))
        .where(and(eq(members.userId, input.ownerUserId), eq(members.role, 'owner')));
      const earlier = input.requestKey
        ? owned.find((o) => creationRequestOf(o.metadata) === input.requestKey)
        : undefined;
      if (earlier) {
        await open(earlier.id);
        return { tenantId: earlier.id, created: false };
      }
      if (input.maxOwned !== undefined && owned.length >= input.maxOwned) {
        throw new WorkspaceLimitReached(input.maxOwned);
      }
    }

    const id = `org_${randomUUID().slice(0, 12)}`;
    await tx.insert(organizations).values(
      organizationRow(id, {
        name: input.name,
        slug: workspaceSlug(input.name),
        plan: input.plan,
        metadata: input.requestKey ? JSON.stringify({ creationRequest: input.requestKey }) : null,
      }),
    );
    await tx.insert(members).values({
      id: `mem_${randomUUID().slice(0, 12)}`,
      organizationId: id,
      userId: input.ownerUserId,
      role: 'owner',
    });
    if (input.ownerName) {
      await tx.update(users).set({ name: input.ownerName }).where(eq(users.id, input.ownerUserId));
    }
    await provisionDefaultsIn(tx, runtime.crypto, id, input.ownerUserId);
    if (input.auditMetadata) {
      await appendAuditEvent(tx, {
        tenantId: id,
        action: 'workspace.created',
        actorKind: 'user',
        actorUserId: input.ownerUserId,
        metadata: input.auditMetadata,
      });
    }
    await open(id);
    return { tenantId: id, created: true };
  });
}
