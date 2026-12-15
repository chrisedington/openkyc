// The worker container's health check: healthy while the job loop has polled the database
// recently. Usage: bun apps/worker/src/healthcheck.ts (exit code 0 when healthy).
import { isAlive } from './heartbeat.ts';

process.exit(isAlive() ? 0 : 1);
