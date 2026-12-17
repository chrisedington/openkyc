import { createHash, randomUUID } from 'node:crypto';
import { and, count, eq, sql } from 'drizzle-orm';
import { Hono } from 'hono';
import { z } from 'zod';
import { bodyLimit } from 'hono/body-limit';
import {
  advanceLiveness,
  failLiveness,
  LIVENESS_LIMITS,
  markLivenessUnavailable,
  startLiveness,
  type LivenessFrame,
  type LivenessHint,
  type LivenessPose,
  type LivenessProgress,
} from '@openkyc/core';
import {
  appendAuditEvent,
  evidence,
  getOrCreateTenantDek,
  livenessSessions,
  withTenant,
  type DbRuntime,
  type LivenessKeptFrame,
  type TenantTx,
} from '@openkyc/db';
import {
  decodeRgb,
  detectFaces,
  FACE_MATCH_THRESHOLD,
  faceEmbedding,
  faceSimilarity,
  faceSize,
  headYaw,
  ImageRejected,
  normaliseUpload,
  VisionUnavailable,
  warmUpFaceModels,
  type Face,
  type NormalisedImage,
  type RgbImage,
} from '@openkyc/vision';
import {
  ApplicantWriteClosedError,
  openForApplicant,
  requireApplicantWrite,
  storeApplicantEvidence,
  type ApplicantCase,
} from './applicant-case.ts';
import { afterInformationRequest } from './applicant-progress.ts';
import type { ServerConfig } from './config.ts';
import { createRateLimiter, type AppVariables } from './middleware.ts';

const MAX_FRAME_BYTES = 600 * 1024;
const POSE_TITLES: Record<LivenessPose, string> = {
  center: 'Liveness selfie · looking at the camera',
  left: 'Liveness selfie · turned left',
  right: 'Liveness selfie · turned right',
};

const StartBody = z.object({ camera: z.literal('unavailable').optional() });

type SessionRow = typeof livenessSessions.$inferSelect;
const progressOf = (row: SessionRow): LivenessProgress => ({ ...row.progress, state: row.state });

const largest = (faces: Face[]) => faces.toSorted((a, b) => b.box.w * b.box.h - a.box.w * a.box.h)[0];

/** Measures one frame: how many faces, and for the main face its head turn and size. */
async function measureFrame(
  jpeg: NormalisedImage,
  at: number,
): Promise<{ frame: LivenessFrame; rgb: RgbImage; face?: Face }> {
  const rgb = await decodeRgb(jpeg);
  const faces = await detectFaces(rgb);
  const face = largest(faces);
  return {
    rgb,
    face,
    frame: {
      faces: faces.length,
      yaw: face ? headYaw(face) : null,
      size: face ? faceSize(face, rgb) : null,
      at,
    },
  };
}

/** Whether a newly kept turned frame shows the same person as the kept center frame. */
async function sameAsCenter(
  runtime: DbRuntime,
  config: ServerConfig,
  tx: TenantTx,
  found: ApplicantCase,
  kept: LivenessKeptFrame[],
  rgb: RgbImage,
  face: Face,
): Promise<boolean> {
  const center = kept.find((f) => f.pose === 'center');
  if (!center) return false;
  const [row] = await tx
    .select({ storageKey: evidence.storageKey })
    .from(evidence)
    .where(and(eq(evidence.id, center.evidenceId), eq(evidence.tenantId, found.tenantId)))
    .limit(1);
  if (!row?.storageKey) return false;
  const dek = await getOrCreateTenantDek(tx, runtime.crypto, found.tenantId);
  const centerRgb = await decodeRgb(
    runtime.crypto.decryptBytes(dek, found.tenantId, await config.storage.getObject(row.storageKey)),
  );
  const centerFace = largest(await detectFaces(centerRgb));
  if (!centerFace) return false;
  const [a, b] = await Promise.all([faceEmbedding(centerRgb, centerFace), faceEmbedding(rgb, face)]);
  return faceSimilarity(a, b) >= FACE_MATCH_THRESHOLD;
}

/** Stores a challenge's new progress, records when it ends, and builds the answer for the browser. */
async function saveProgress(
  tx: TenantTx,
  row: SessionRow,
  progress: LivenessProgress,
  kept: LivenessKeptFrame[],
  hint: LivenessHint,
  acceptedPose?: LivenessPose,
) {
  const { state, ...stored } = progress;
  await tx
    .update(livenessSessions)
    .set({ state, progress: stored, keptFrames: kept, updatedAt: new Date() })
    .where(and(eq(livenessSessions.id, row.id), eq(livenessSessions.tenantId, row.tenantId)));
  if (state !== row.state) {
    await appendAuditEvent(tx, {
      tenantId: row.tenantId,
      caseId: row.caseId,
      action: 'applicant.liveness_finished',
      actorKind: 'applicant',
      metadata: { livenessSessionId: row.id, state, keptFrames: kept.length },
    });
  }
  return { state, hint, acceptedPose, steps: progress.steps, stepIndex: progress.stepIndex };
}

/**
 * The built-in liveness challenge. The browser asks for a challenge, then posts camera frames
 * one at a time; the server measures each frame and answers with what to do next. Only the frame
 * that completes each pose is kept, as evidence. See `@openkyc/core` liveness for what it proves.
 */
export function registerApplicantLivenessRoutes(
  app: Hono<{ Variables: AppVariables }>,
  runtime: DbRuntime,
  config: ServerConfig,
): void {
  const limit = createRateLimiter(config);
  const startLimiter = limit({ name: 'applicant-liveness-start', max: 20, windowMs: 60_000 });
  // Per link, so applicants sharing an address do not slow each other down (each challenge sends
  // about three frames a second), with a looser cap per address so made-up links cannot bypass it.
  const frameAddressLimiter = limit({
    name: 'applicant-liveness-frames-address',
    max: 1200,
    windowMs: 60_000,
  });
  const frameLimiter = limit({
    name: 'applicant-liveness-frames',
    max: 240,
    windowMs: 60_000,
    keyOf: (c) =>
      `link:${createHash('sha256')
        .update(c.req.param('token') ?? '')
        .digest('hex')
        .slice(0, 32)}`,
  });

  app.post('/api/applicant/:token/liveness', startLimiter, async (c) => {
    const gate = await openForApplicant(runtime, c.req.param('token'));
    if (!gate.ok) return c.json(gate.body, gate.status);
    const found = gate.found;
    // An applicant with no usable camera can end the step. That only sends their case to a person,
    // so trusting what the browser says here cannot make a check pass.
    const body = StartBody.safeParse(await c.req.json().catch(() => ({})));
    const noCamera = body.success && body.data.camera === 'unavailable';
    // Without the face models nothing can be measured: end the challenge at once rather than
    // asking the applicant to perform for a camera nobody is watching.
    const modelsReady =
      noCamera ||
      (await warmUpFaceModels().then(
        () => true,
        (error: unknown) => {
          if (error instanceof VisionUnavailable) return false;
          throw error;
        },
      ));
    const started = startLiveness(Date.now());
    const { state, ...progress } = noCamera
      ? markLivenessUnavailable(started, 'The applicant said they could not use a camera.')
      : modelsReady
        ? started
        : markLivenessUnavailable(started, 'Face checks are not installed on this server.');
    const id = `lv_${randomUUID().slice(0, 12)}`;
    const attemptsLeft = await withTenant(runtime.db, found.tenantId, async (tx): Promise<number | null> => {
      await requireApplicantWrite(tx, found);
      // Serialise starts per case so two tabs cannot both take the last attempt.
      await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${`liveness:${found.id}`}))`);
      const [used] = await tx
        .select({ n: count() })
        .from(livenessSessions)
        .where(
          and(
            eq(livenessSessions.caseId, found.id),
            eq(livenessSessions.tenantId, found.tenantId),
            afterInformationRequest(found, livenessSessions.createdAt),
          ),
        );
      const left = LIVENESS_LIMITS.maxAttempts - Number(used?.n ?? 0);
      if (left <= 0) return null;
      await tx
        .insert(livenessSessions)
        .values({ id, tenantId: found.tenantId, caseId: found.id, state, progress });
      await appendAuditEvent(tx, {
        tenantId: found.tenantId,
        caseId: found.id,
        action: 'applicant.liveness_started',
        actorKind: 'applicant',
        metadata: { livenessSessionId: id, state },
      });
      return left - 1;
    }).catch((error: unknown) => {
      if (error instanceof ApplicantWriteClosedError) return error;
      throw error;
    });
    if (attemptsLeft instanceof ApplicantWriteClosedError)
      return c.json({ error: 'invalid_state', message: attemptsLeft.message }, 400);
    if (attemptsLeft === null) {
      return c.json(
        {
          error: 'attempts_exhausted',
          message:
            'The selfie step has been tried the most times allowed. A person will check your photos instead.',
        },
        409,
      );
    }
    return c.json(
      {
        id,
        state,
        steps: progress.steps,
        stepIndex: 0,
        attemptsLeft,
        expiresAt: new Date(progress.expiresAt).toISOString(),
      },
      201,
    );
  });

  app.post(
    '/api/applicant/:token/liveness/:sessionId/frames',
    frameAddressLimiter,
    frameLimiter,
    bodyLimit({ maxSize: MAX_FRAME_BYTES + 16 * 1024, onError: (c) => c.json({ error: 'too_large' }, 413) }),
    async (c) => {
      const at = Date.now();
      const gate = await openForApplicant(runtime, c.req.param('token'));
      if (!gate.ok) return c.json(gate.body, gate.status);
      const found = gate.found;
      const form = await c.req.parseBody().catch(() => null);
      const file = form?.['frame'];
      if (!(file instanceof File) || file.size === 0 || file.size > MAX_FRAME_BYTES) {
        return c.json({ error: 'validation_error', message: 'Send one camera frame.' }, 400);
      }
      let jpeg: NormalisedImage;
      try {
        jpeg = (await normaliseUpload(Buffer.from(await file.arrayBuffer()), { maxSide: 720 })).jpeg;
      } catch (error) {
        if (error instanceof ImageRejected) return c.json({ error: error.code, message: error.message }, 422);
        throw error;
      }
      const measured = await measureFrame(jpeg, at).catch((error: unknown) => {
        if (error instanceof VisionUnavailable) return null;
        throw error;
      });

      const result = await withTenant(runtime.db, found.tenantId, async (tx) => {
        await requireApplicantWrite(tx, found);
        const [row] = await tx
          .select()
          .from(livenessSessions)
          .where(
            and(
              eq(livenessSessions.id, c.req.param('sessionId')),
              eq(livenessSessions.caseId, found.id),
              eq(livenessSessions.tenantId, found.tenantId),
            ),
          )
          .for('update');
        if (!row) return null;

        if (!measured) {
          const ended = markLivenessUnavailable(
            progressOf(row),
            'Face checks stopped working on this server.',
          );
          return saveProgress(tx, row, ended, row.keptFrames, 'unavailable');
        }
        let { progress, hint, acceptedPose } = advanceLiveness(progressOf(row), measured.frame);
        let kept = row.keptFrames;
        if (acceptedPose && measured.face) {
          const same =
            acceptedPose === 'center' ||
            (await sameAsCenter(runtime, config, tx, found, kept, measured.rgb, measured.face));
          if (same) {
            const sha256 = createHash('sha256').update(jpeg).digest('hex');
            const evidenceId = await storeApplicantEvidence(
              runtime,
              config,
              tx,
              found,
              {
                kind: 'selfie',
                title: POSE_TITLES[acceptedPose],
                bytes: jpeg,
                mimeType: 'image/jpeg',
                sha256,
              },
              { metadata: { livenessSessionId: row.id, pose: acceptedPose } },
            );
            kept = [...kept, { pose: acceptedPose, evidenceId, sha256 }];
          } else {
            progress = failLiveness(progressOf(row), 'The face changed during the challenge.');
            hint = 'failed';
            acceptedPose = undefined;
          }
        }

        return saveProgress(tx, row, progress, kept, hint, acceptedPose);
      }).catch((error: unknown) => {
        if (error instanceof ApplicantWriteClosedError) return error;
        throw error;
      });
      if (result instanceof ApplicantWriteClosedError)
        return c.json({ error: 'invalid_state', message: result.message }, 400);
      if (!result) return c.json({ error: 'not_found' }, 404);
      return c.json(result);
    },
  );
}
