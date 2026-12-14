import type { StorageAdapter } from '@openkyc/adapters';
import type { FaceVerification } from '@openkyc/agents';
import type { DbRuntime } from '@openkyc/db';
import {
  decodeRgb,
  detectFaces,
  FACE_MATCH_THRESHOLD,
  faceEmbedding,
  faceSimilarity,
  VisionUnavailable,
  type Face,
} from '@openkyc/vision';

/** Below the model's threshold the faces are different people; up to here a person compares them. */
export const FACE_REVIEW_BELOW = 0.5;

/** Stored images the face check needs, found when the case was loaded. */
export interface FaceInputs {
  portrait: { evidenceId: string; storageKey: string } | null;
  /** Whether the portrait is on the photo whose MRZ the identity check reads. */
  portraitOnMrzImage: boolean;
  selfie: { evidenceId: string; storageKey: string } | null;
  liveness: FaceVerification['liveness'];
  /** Every frame kept from the liveness challenge, cited by the check. */
  frameEvidenceIds: string[];
}

const largest = (faces: Face[]) => faces.toSorted((a, b) => b.box.w * b.box.h - a.box.w * a.box.h)[0];

/**
 * Compares the selfie from the liveness challenge with the portrait on the identity document.
 * Runs outside any database transaction: it fetches and decrypts two images and runs two models.
 */
export async function verifyFaces(
  runtime: DbRuntime,
  storage: StorageAdapter,
  dek: Buffer,
  tenantId: string,
  inputs: FaceInputs,
): Promise<FaceVerification> {
  const notCompared = (detail: string): FaceVerification => ({
    liveness: inputs.liveness,
    match: {
      similarity: null,
      threshold: FACE_MATCH_THRESHOLD,
      reviewBelow: FACE_REVIEW_BELOW,
      portraitOnMrzImage: inputs.portraitOnMrzImage,
      detail,
    },
    evidenceIds: inputs.frameEvidenceIds,
  });
  if (!inputs.selfie) return notCompared('There is no selfie from a liveness challenge to compare.');
  if (!inputs.portrait) return notCompared('No portrait was found on the identity document.');

  const embed = async (key: string) => {
    const rgb = await decodeRgb(runtime.crypto.decryptBytes(dek, tenantId, await storage.getObject(key)));
    const face = largest(await detectFaces(rgb));
    return face ? faceEmbedding(rgb, face) : null;
  };
  try {
    const [selfie, portrait] = await Promise.all([
      embed(inputs.selfie.storageKey),
      embed(inputs.portrait.storageKey),
    ]);
    if (!selfie) return notCompared('No face was found in the selfie.');
    if (!portrait) return notCompared('No face was found on the identity document.');
    const similarity = faceSimilarity(selfie, portrait);
    return {
      liveness: inputs.liveness,
      match: {
        similarity,
        threshold: FACE_MATCH_THRESHOLD,
        reviewBelow: FACE_REVIEW_BELOW,
        portraitOnMrzImage: inputs.portraitOnMrzImage,
        detail: 'Selfie compared with the portrait on the identity document.',
      },
      evidenceIds: [inputs.portrait.evidenceId, ...inputs.frameEvidenceIds],
    };
  } catch (error) {
    if (error instanceof VisionUnavailable)
      return notCompared('The face models are not installed on this server.');
    throw error;
  }
}
