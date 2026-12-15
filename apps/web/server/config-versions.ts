import { and, asc, desc, eq, inArray, sql } from 'drizzle-orm';
import type { PgTable } from 'drizzle-orm/pg-core';
import type { WorkflowDefinition } from '@openkyc/core';
import { policies, questionnaires, workflows, type TenantTx } from '@openkyc/db';

// Flows, policies and questionnaires are published as numbered versions of a slug. The newest
// version of a slug is the one new cases use; a case keeps the versions it started with.

type Versioned = typeof workflows | typeof policies | typeof questionnaires;

/** A version's own id names its slug; a subject type names the slug of its first-published flow. */
export type VersionPick = { id: string } | { subjectType: string };

/** The newest version of the slug `pick` names, in this workspace; undefined when there is none. */
export async function newestVersion<T extends Versioned>(
  tx: TenantTx,
  table: T,
  tenantId: string,
  pick: VersionPick,
): Promise<T['$inferSelect'] | undefined> {
  const owned = eq(table.tenantId, tenantId);
  const slug =
    'id' in pick
      ? tx
          .select({ slug: table.slug })
          .from(table as PgTable)
          .where(and(owned, eq(table.id, pick.id)))
      : tx
          .select({ slug: table.slug })
          .from(table as PgTable)
          .where(and(owned, eq(table.subjectType, pick.subjectType)))
          .orderBy(asc(table.createdAt), asc(table.slug))
          .limit(1);
  const [row] = await tx
    .select()
    .from(table as PgTable)
    .where(and(owned, inArray(table.slug, slug)))
    .orderBy(desc(table.version))
    .limit(1);
  return row as T['$inferSelect'] | undefined;
}

/** The newest version of every slug in this workspace, people's first. */
export async function newestOfEach<T extends Versioned>(
  tx: TenantTx,
  table: T,
  tenantId: string,
): Promise<Array<T['$inferSelect']>> {
  const rows = (await tx
    .selectDistinctOn([table.slug])
    .from(table as PgTable)
    .where(eq(table.tenantId, tenantId))
    .orderBy(table.slug, desc(table.version))) as Array<T['$inferSelect']>;
  const rank = (row: T['$inferSelect']) => (row.subjectType === 'person' ? 0 : 1);
  return rows.toSorted((a, b) => rank(a) - rank(b) || a.slug.localeCompare(b.slug));
}

/** The flow with each questionnaire step pointing at that questionnaire's newest version. */
export async function withNewestQuestionnaires(
  tx: TenantTx,
  tenantId: string,
  definition: WorkflowDefinition,
): Promise<WorkflowDefinition> {
  const steps = [];
  for (const step of definition.steps) {
    const newest = step.questionnaireId
      ? await newestVersion(tx, questionnaires, tenantId, { id: step.questionnaireId })
      : undefined;
    steps.push(newest ? { ...step, questionnaireId: newest.id } : step);
  }
  return { ...definition, steps };
}

export type Refusal = { error: string; message: string };

const subjects: Record<string, string> = { person: 'people', business: 'businesses' };

/**
 * The next version number of a slug, holding its publishing until this transaction ends, so two
 * publishes at once number their versions one after the other instead of colliding. A slug keeps
 * its subject type: a business version of a people flow would become the people default.
 */
export async function nextVersion(
  tx: TenantTx,
  table: Versioned,
  tenantId: string,
  def: { slug: string; subjectType: string },
): Promise<{ version: number } | { refused: Refusal }> {
  const key = `publish:${tenantId}:${tableName(table)}:${def.slug}`;
  await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${key}, 0))`);
  const [latest] = await tx
    .select({ version: table.version, subjectType: table.subjectType })
    .from(table as PgTable)
    .where(and(eq(table.tenantId, tenantId), eq(table.slug, def.slug)))
    .orderBy(desc(table.version))
    .limit(1);
  if (latest && latest.subjectType !== def.subjectType) {
    const was = subjects[latest.subjectType] ?? latest.subjectType;
    const now = subjects[def.subjectType] ?? def.subjectType;
    return {
      refused: {
        error: 'subject_type_changed',
        message: `${def.slug} checks ${was}. Publish one for ${now} under a new slug.`,
      },
    };
  }
  return { version: (latest?.version ?? 0) + 1 };
}

const tableName = (table: Versioned) =>
  table === workflows ? 'workflows' : table === policies ? 'policies' : 'questionnaires';

/** Whether an id is one of this workspace's own policies or questionnaires. */
export async function ownsVersion(
  tx: TenantTx,
  table: typeof policies | typeof questionnaires,
  tenantId: string,
  id: string,
): Promise<boolean> {
  const [row] = await tx
    .select({ id: table.id })
    .from(table as PgTable)
    .where(and(eq(table.tenantId, tenantId), eq(table.id, id)))
    .limit(1);
  return Boolean(row);
}
