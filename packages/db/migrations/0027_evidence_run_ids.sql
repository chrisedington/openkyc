-- Each investigation's evidence now names the run that gathered it, so a case whose checks ran
-- again can show the latest run's sources (decision 0041). Evidence written before this is matched
-- to its run by time: a run and its evidence are written in one transaction, and both took that
-- transaction's start time. Applicant uploads, which name their slot, are left alone.
UPDATE "evidence" AS "e" SET "metadata" = "e"."metadata" || jsonb_build_object('runId', "r"."id") FROM "agent_runs" AS "r" WHERE "r"."case_id" = "e"."case_id" AND "r"."tenant_id" = "e"."tenant_id" AND "r"."started_at" = "e"."created_at" AND NOT ("e"."metadata" ? 'slot') AND NOT ("e"."metadata" ? 'runId');
