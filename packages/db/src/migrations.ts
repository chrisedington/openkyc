import type { Pool } from 'pg';
import { AUTH_AND_CASE_DDL } from './migrations-ddl.ts';
import { AUDIT_IMMUTABILITY_SQL, EVIDENCE_AND_OPS_DDL } from './migrations-ops.ts';

export const TENANT_SCOPED_TABLES = [
  'api_keys',
  'policies',
  'questionnaires',
  'workflows',
  'subjects',
  'cases',
  'ownership_nodes',
  'evidence',
  'checks',
  'screening_matches',
  'questionnaire_responses',
  'device_ip_reports',
  'agent_runs',
  'agent_traces',
  'recommendations',
  'decisions',
  'case_notes',
  'provider_configs',
  'webhooks',
  'webhook_deliveries',
  'audit_events',
] as const;

function rlsPolicySql(table: string): string {
  return `
    ALTER TABLE ${table} ENABLE ROW LEVEL SECURITY;
    DROP POLICY IF EXISTS tenant_isolation_policy ON ${table};
    CREATE POLICY tenant_isolation_policy ON ${table}
      USING (
        current_setting('app.current_tenant_id', true) IS NOT NULL
        AND current_setting('app.current_tenant_id', true) <> ''
        AND tenant_id = current_setting('app.current_tenant_id', true)
      )
      WITH CHECK (
        current_setting('app.current_tenant_id', true) IS NOT NULL
        AND current_setting('app.current_tenant_id', true) <> ''
        AND tenant_id = current_setting('app.current_tenant_id', true)
      );
  `;
}

export async function runMigrations(pool: Pool): Promise<void> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query(AUTH_AND_CASE_DDL);
    await client.query(EVIDENCE_AND_OPS_DDL);
    await client.query(AUDIT_IMMUTABILITY_SQL);
    await client.query(TENANT_SCOPED_TABLES.map((t) => rlsPolicySql(t)).join('\n'));
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}
