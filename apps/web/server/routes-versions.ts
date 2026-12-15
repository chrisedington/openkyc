import { randomUUID } from 'node:crypto';
import type { Hono } from 'hono';
import type { z } from 'zod';
import {
  ADMIN_ROLES,
  PolicyConfigSchema,
  QuestionnaireTemplateSchema,
  WorkflowDefinitionSchema,
  type WorkflowDefinition,
} from '@openkyc/core';
import {
  appendAuditEvent,
  policies,
  questionnaires,
  withTenant,
  workflows,
  type DbRuntime,
  type TenantTx,
} from '@openkyc/db';
import type { OpenKycAuth } from './auth.ts';
import { newestOfEach, nextVersion, ownsVersion, type Refusal } from './config-versions.ts';
import { createGuard, sessionAuth, userIdOf, type AppVariables } from './middleware.ts';

const newId = (prefix: string) => `${prefix}_${randomUUID().slice(0, 12)}`;

/** A refusal the console can show as it is: the first field that is wrong, and why. */
function invalid(issues: z.core.$ZodIssue[]) {
  const first = issues[0];
  const where = first?.path.length ? `${first.path.join('.')}: ` : '';
  return { error: 'validation_error', message: `${where}${first?.message ?? 'Invalid input.'}`, issues };
}

/** Why a flow cannot be published: it names a policy or questionnaire this workspace does not have. */
async function unknownReference(
  tx: TenantTx,
  tenantId: string,
  def: WorkflowDefinition,
): Promise<Refusal | null> {
  if (def.policyId && !(await ownsVersion(tx, policies, tenantId, def.policyId))) {
    return { error: 'unknown_policy', message: `This workspace has no policy ${def.policyId}.` };
  }
  for (const step of def.steps) {
    if (step.questionnaireId && !(await ownsVersion(tx, questionnaires, tenantId, step.questionnaireId))) {
      return {
        error: 'unknown_questionnaire',
        message: `This workspace has no questionnaire ${step.questionnaireId}.`,
      };
    }
  }
  return null;
}

/**
 * Lists and publishes flows, questionnaires and policies. Each publish is a new version of its slug,
 * and lists show the newest version of each, the one new cases use. A key with `workflows:manage`
 * reads the lists; publishing takes a signed-in admin.
 */
export function registerVersionRoutes(
  app: Hono<{ Variables: AppVariables }>,
  runtime: DbRuntime,
  auth: OpenKycAuth,
): void {
  const guard = createGuard(runtime, auth);

  app.get('/api/v1/workflows', guard({ scope: 'workflows:manage' }), async (c) => {
    const { tenantId } = c.get('auth');
    const rows = await withTenant(runtime.db, tenantId, (tx) => newestOfEach(tx, workflows, tenantId));
    return c.json({ workflows: rows });
  });

  // Each publish changes what every new case is held to, so only an admin, signed in, publishes.
  app.post('/api/v1/workflows', guard({ sessionOnly: true, roles: ADMIN_ROLES }), async (c) => {
    const authCtx = sessionAuth(c);
    const { tenantId } = authCtx;
    const parsed = WorkflowDefinitionSchema.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json(invalid(parsed.error.issues), 400);
    const def = parsed.data;

    const result = await withTenant(runtime.db, tenantId, async (tx) => {
      const refused = await unknownReference(tx, tenantId, def);
      if (refused) return { refused };
      const next = await nextVersion(tx, workflows, tenantId, def);
      if ('refused' in next) return next;
      const { version } = next;
      const id = newId('wf');
      const [row] = await tx
        .insert(workflows)
        .values({
          id,
          tenantId,
          slug: def.slug,
          version,
          name: def.name,
          subjectType: def.subjectType,
          mode: def.mode,
          policyId: def.policyId || null,
          definition: { ...def, id, version },
        })
        .returning();
      await appendAuditEvent(tx, {
        tenantId,
        action: 'workflow.published',
        actorKind: 'operator',
        actorUserId: userIdOf(authCtx),
        metadata: { workflowId: id, slug: def.slug, version, mode: def.mode },
      });
      return { row };
    });
    if ('refused' in result) return c.json(result.refused, 400);
    return c.json({ workflow: result.row }, 201);
  });

  app.get('/api/v1/questionnaires', guard({ scope: 'workflows:manage' }), async (c) => {
    const { tenantId } = c.get('auth');
    const rows = await withTenant(runtime.db, tenantId, (tx) => newestOfEach(tx, questionnaires, tenantId));
    return c.json({ questionnaires: rows });
  });

  app.post('/api/v1/questionnaires', guard({ sessionOnly: true, roles: ADMIN_ROLES }), async (c) => {
    const authCtx = sessionAuth(c);
    const { tenantId } = authCtx;
    const parsed = QuestionnaireTemplateSchema.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json(invalid(parsed.error.issues), 400);
    const def = parsed.data;

    const result = await withTenant(runtime.db, tenantId, async (tx) => {
      const next = await nextVersion(tx, questionnaires, tenantId, def);
      if ('refused' in next) return next;
      const { version } = next;
      const id = newId('q');
      const [inserted] = await tx
        .insert(questionnaires)
        .values({
          id,
          tenantId,
          slug: def.slug,
          version,
          name: def.name,
          subjectType: def.subjectType,
          definition: { ...def, id, version },
        })
        .returning();
      await appendAuditEvent(tx, {
        tenantId,
        action: 'questionnaire.published',
        actorKind: 'operator',
        actorUserId: userIdOf(authCtx),
        metadata: { questionnaireId: id, slug: def.slug, version },
      });
      return { row: inserted };
    });
    if ('refused' in result) return c.json(result.refused, 400);
    return c.json({ questionnaire: result.row }, 201);
  });

  app.get('/api/v1/policies', guard({ scope: 'workflows:manage' }), async (c) => {
    const { tenantId } = c.get('auth');
    const rows = await withTenant(runtime.db, tenantId, (tx) => newestOfEach(tx, policies, tenantId));
    return c.json({ policies: rows });
  });

  app.post('/api/v1/policies', guard({ sessionOnly: true, roles: ADMIN_ROLES }), async (c) => {
    const authCtx = sessionAuth(c);
    const { tenantId } = authCtx;
    const parsed = PolicyConfigSchema.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json(invalid(parsed.error.issues), 400);
    const pol = parsed.data;

    const result = await withTenant(runtime.db, tenantId, async (tx) => {
      const next = await nextVersion(tx, policies, tenantId, pol);
      if ('refused' in next) return next;
      const { version } = next;
      const id = newId('pol');
      const [inserted] = await tx
        .insert(policies)
        .values({
          id,
          tenantId,
          slug: pol.slug,
          version,
          name: pol.name,
          subjectType: pol.subjectType,
          config: { ...pol, id, version },
          createdByUserId: userIdOf(authCtx),
          publishedAt: new Date(),
        })
        .returning();
      await appendAuditEvent(tx, {
        tenantId,
        action: 'policy.published',
        actorKind: 'operator',
        actorUserId: userIdOf(authCtx),
        metadata: { policyId: id, slug: pol.slug, version },
      });
      return { row: inserted };
    });
    if ('refused' in result) return c.json(result.refused, 400);
    return c.json({ policy: result.row }, 201);
  });
}
