import { createHash, randomUUID } from 'node:crypto';
import { and, eq } from 'drizzle-orm';
import { Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import {
  advanceLiveness,
  failLiveness,
  startLiveness,
  type LivenessFrame,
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
  type Face,
  type NormalisedImage,
  type RgbImage,
} from '@openkyc/vision';
import { resolveApplicantCase, storeApplicantEvidence, type ApplicantCase } from './applicant-case.ts';
import type { ServerConfig } from './config.ts';
import { createRateLimiter, type AppVariables } from './middleware.ts';

const MAX_FRAME_BYTES = 600 * 1024;
const POSE_TITLES: Record<LivenessPose, string> = {
  center: 'Liveness selfie · looking at the camera',
  left: 'Liveness selfie · turned left',
  right: 'Liveness selfie · turned right',
};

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
  const limiter = createRateLimiter(config)({ name: 'applicant-liveness', max: 300, windowMs: 60_000 });

  app.post('/api/applicant/:token/liveness', limiter, async (c) => {
    const found = await resolveApplicantCase(runtime, c.req.param('token'));
    if (!found || found.state !== 'awaiting_applicant') {
      return c.json({ error: 'invalid_state', message: 'This verification is not accepting a selfie.' }, 400);
    }
    const { state, ...progress } = startLiveness(Date.now());
    const id = `lv_${randomUUID().slice(0, 12)}`;
    await withTenant(runtime.db, found.tenantId, async (tx) => {
      await tx
        .insert(livenessSessions)
        .values({ id, tenantId: found.tenantId, caseId: found.id, state, progress });
      await appendAuditEvent(tx, {
        tenantId: found.tenantId,
        caseId: found.id,
        action: 'applicant.liveness_started',
        actorKind: 'applicant',
        metadata: { livenessSessionId: id },
      });
    });
    return c.json(
      {
        id,
        state,
        steps: progress.steps,
        stepIndex: 0,
        expiresAt: new Date(progress.expiresAt).toISOString(),
      },
      201,
    );
  });

  app.post(
    '/api/applicant/:token/liveness/:sessionId/frames',
    limiter,
    bodyLimit({ maxSize: MAX_FRAME_BYTES + 16 * 1024, onError: (c) => c.json({ error: 'too_large' }, 413) }),
    async (c) => {
      const at = Date.now();
      const found = await resolveApplicantCase(runtime, c.req.param('token'));
      if (!found || found.state !== 'awaiting_applicant') return c.json({ error: 'invalid_state' }, 400);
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
      const measured = await measureFrame(jpeg, at);

      const result = await withTenant(runtime.db, found.tenantId, async (tx) => {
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
              { livenessSessionId: row.id, pose: acceptedPose },
            );
            kept = [...kept, { pose: acceptedPose, evidenceId, sha256 }];
          } else {
            progress = failLiveness(progressOf(row), 'The face changed during the challenge.');
            hint = 'failed';
            acceptedPose = undefined;
          }
        }

        const { state, ...stored } = progress;
        await tx
          .update(livenessSessions)
          .set({ state, progress: stored, keptFrames: kept, updatedAt: new Date() })
          .where(and(eq(livenessSessions.id, row.id), eq(livenessSessions.tenantId, found.tenantId)));
        if (state !== row.state) {
          await appendAuditEvent(tx, {
            tenantId: found.tenantId,
            caseId: found.id,
            action: 'applicant.liveness_finished',
            actorKind: 'applicant',
            metadata: { livenessSessionId: row.id, state, keptFrames: kept.length },
          });
        }
        return { state, hint, acceptedPose, steps: progress.steps, stepIndex: progress.stepIndex };
      });
      if (!result) return c.json({ error: 'not_found' }, 404);
      return c.json(result);
    },
  );
}
