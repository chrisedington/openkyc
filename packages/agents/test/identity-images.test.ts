import { describe, expect, it } from 'vitest';
import { DEFAULT_KYC_POLICY, ICAO_SPECIMEN_MRZ_TD3, STARTER_KYC_WORKFLOW } from '@openkyc/core';
import {
  EvidenceLedger,
  identityImages,
  livenessFaceCheck,
  type CaseInvestigationInput,
  type FaceVerification,
  type SubmittedDocumentInput,
} from '../src/index.ts';

const doc = (id: string, reading: SubmittedDocumentInput['reading']): SubmittedDocumentInput => ({
  id,
  kind: 'id_document',
  filename: `${id}.jpg`,
  reading,
});
const passportPage = doc('passport', {
  side: 'front',
  mrzLines: [...ICAO_SPECIMEN_MRZ_TD3],
  portraitFound: true,
  qualityProblems: [],
});
const otherFace = doc('other-face', { side: 'back', portraitFound: true, qualityProblems: [] });

describe('identity images', () => {
  it('takes the portrait from the photo whose MRZ is read', () => {
    // A second photo with a different face, uploaded as the "back", must not replace the portrait.
    const images = identityImages([otherFace, passportPage]);
    expect(images.mrz?.id).toBe('passport');
    expect(images.portrait?.id).toBe('passport');
    expect(images.portraitOnMrzImage).toBe(true);
  });

  it('marks an MRZ and a portrait on separate photos as not tied together', () => {
    const cardFront = doc('card-front', { side: 'front', portraitFound: true, qualityProblems: [] });
    const cardBack = doc('card-back', { side: 'back', mrzLines: ['I<UTO'], qualityProblems: [] });
    const images = identityImages([cardBack, cardFront]);
    expect(images).toMatchObject({ portraitOnMrzImage: false });
    expect(images.mrz?.id).toBe('card-back');
    expect(images.portrait?.id).toBe('card-front');
  });
});

const face = (portraitOnMrzImage: boolean): FaceVerification => ({
  liveness: { status: 'passed', method: 'builtin_head_turn', detail: 'Done.' },
  match: { similarity: 0.82, threshold: 0.363, reviewBelow: 0.5, portraitOnMrzImage, detail: 'Compared.' },
  evidenceIds: [],
});
const input = (faceVerification: FaceVerification): CaseInvestigationInput => ({
  caseId: 'case_portrait',
  tenantId: 'org_portrait',
  subjectType: 'person',
  documents: [{ id: 'selfie', kind: 'selfie', filename: 'selfie.jpg' }],
  faceVerification,
  policy: {
    ...DEFAULT_KYC_POLICY,
    autoApprove: { ...DEFAULT_KYC_POLICY.autoApprove, trustBuiltInLiveness: true },
  },
  workflow: STARTER_KYC_WORKFLOW,
});

describe('face check with a portrait from another photo', () => {
  it('goes to a person even with a strong match and trusted liveness', () => {
    const check = livenessFaceCheck(input(face(false)), new EvidenceLedger(new Date()));
    expect(check?.status).toBe('review');
    expect(check?.detail).toMatch(/different photos/);
  });

  it('passes when the portrait is on the verified photo and policy trusts the liveness', () => {
    expect(livenessFaceCheck(input(face(true)), new EvidenceLedger(new Date()))?.status).toBe('passed');
  });
});
