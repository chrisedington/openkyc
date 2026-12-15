# @openkyc/pipeline

Runs a submitted case from stored evidence to a recommendation. The web server (inline mode) and
the worker both call it, so there is one path from submission to review:

1. `buildTenantAdapters` resolves the tenant's configured providers. Fixture providers stand in
   for unconfigured ones only outside production.
2. `investigateCase` loads the case, runs the agents outside any database transaction, then
   persists checks, evidence, matches and the recommendation and moves the case on through the
   state machine.
3. `purgeExpiredEvidence` deletes stored files and payloads past their retention date.
