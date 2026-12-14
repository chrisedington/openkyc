import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { LIVENESS_LIMITS, startLiveness } from '@openkyc/core';
import { cases, livenessSessions, withTenant } from '@openkyc/db';
import { eq } from 'drizzle-orm';
import { createApiFixture, fixturePhoto, type ApiFixture } from './api-test-fixture.ts';

// This file runs without the face models, as a server would before `pnpm models:fetch`. Vitest
// gives each test file its own process, so the empty folder does not affect other files.
const emptyModels = mkdtempSync(join(tmpdir(), 'openkyc-no-models-'));
process.env['OPENKYC_MODELS_DIR'] = emptyModels;

function frame(): FormData {
  const form = new FormData();
  form.set('frame', new File([new Uint8Array(fixturePhoto('person-a-selfie-front'))], 'frame.jpg'));
  return form;
}

interface Progress {
  missingSteps: string[];
  progress: { liveness: { state: string | null; attemptsLeft: number; settled: boolean } };
}

describe('liveness routes', () => {
  let api: ApiFixture;

  beforeAll(async () => {
    api = await createApiFixture();
  });

  afterAll(async () => {
    await api?.drop();
    rmSync(emptyModels, { recursive: true, force: true });
  });

  const post = (path: string, body?: FormData) => api.server.app.request(path, { method: 'POST', body });
  const progressOf = async (token: string) =>
    (await (await api.server.app.request(`/api/applicant/${token}`)).json()) as Progress;

  /** A challenge stored as running, as one would be had the models been there when it started. */
  async function activeChallenge(caseId: string): Promise<string> {
    const [row] = await api.runtime.db
      .select({ tenantId: cases.tenantId })
      .from(cases)
      .where(eq(cases.id, caseId));
    const { state, ...progress } = startLiveness(Date.now());
    const id = `lv_test_${caseId.slice(-6)}`;
    await withTenant(api.runtime.db, row!.tenantId, (tx) =>
      tx.insert(livenessSessions).values({ id, tenantId: row!.tenantId, caseId, state, progress }),
    );
    return id;
  }

  it('never lets one applicant link post frames to another case’s challenge', async () => {
    const caseA = await api.createKycCase(api.keyA);
    const caseB = await api.createKycCase(api.keyB);
    const challengeB = await activeChallenge(caseB.id);

    const crossTenant = await post(
      `/api/applicant/${caseA.applicantToken}/liveness/${challengeB}/frames`,
      frame(),
    );
    expect(crossTenant.status).toBe(404);

    const caseA2 = await api.createKycCase(api.keyA);
    const challengeA2 = await activeChallenge(caseA2.id);
    const sameTenant = await post(
      `/api/applicant/${caseA.applicantToken}/liveness/${challengeA2}/frames`,
      frame(),
    );
    expect(sameTenant.status).toBe(404);
  });

  it('ends the challenge, rather than failing every frame, when the face models are missing', async () => {
    const kyc = await api.createKycCase(api.keyA);
    const started = await post(`/api/applicant/${kyc.applicantToken}/liveness`);
    expect(started.status).toBe(201);
    expect(((await started.json()) as { state: string }).state).toBe('unavailable');

    // A challenge that was already running when the models went missing ends on its next frame.
    const running = await activeChallenge(kyc.id);
    const answer = await post(`/api/applicant/${kyc.applicantToken}/liveness/${running}/frames`, frame());
    expect(answer.status).toBe(200);
    expect(((await answer.json()) as { state: string }).state).toBe('unavailable');

    const { progress, missingSteps } = await progressOf(kyc.applicantToken);
    expect(progress.liveness.settled).toBe(true);
    expect(missingSteps).not.toContain('liveness_selfie');
  });

  it('lets an applicant without a camera move on, for a person to review', async () => {
    const kyc = await api.createKycCase(api.keyA);
    const res = await api.server.app.request(`/api/applicant/${kyc.applicantToken}/liveness`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ camera: 'unavailable' }),
    });
    expect(res.status).toBe(201);
    expect(((await res.json()) as { state: string }).state).toBe('unavailable');
    const { progress, missingSteps } = await progressOf(kyc.applicantToken);
    expect(progress.liveness).toMatchObject({ state: 'unavailable', settled: true });
    expect(missingSteps).not.toContain('liveness_selfie');
  });

  it('allows a fixed number of attempts, then settles the step for a person to review', async () => {
    const kyc = await api.createKycCase(api.keyA);
    for (let i = 0; i < LIVENESS_LIMITS.maxAttempts; i++) {
      expect((await post(`/api/applicant/${kyc.applicantToken}/liveness`)).status).toBe(201);
    }
    const refused = await post(`/api/applicant/${kyc.applicantToken}/liveness`);
    expect(refused.status).toBe(409);
    expect(((await refused.json()) as { error: string }).error).toBe('attempts_exhausted');
    const { progress } = await progressOf(kyc.applicantToken);
    expect(progress.liveness).toMatchObject({ attemptsLeft: 0, settled: true });
  });
});
