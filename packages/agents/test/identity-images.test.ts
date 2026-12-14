import { describe, expect, it } from 'vitest';
import { DEFAULT_KYC_POLICY, ICAO_SPECIMEN_MRZ_TD3, STARTER_KYC_WORKFLOW } from '@openkyc/core';
import {
  BuiltinDeviceIpAdapter,
  DeterministicDecisionAdapter,
  DeterministicModelAdapter,
  LocalSanctionsAdapter,
} from '@openkyc/adapters';
import {
  EvidenceLedger,
  identityImages,
  livenessFaceCheck,
  runDocumentSpecialist,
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
    expect(check?.reasonCodes).toEqual(['PORTRAIT_NOT_ON_VERIFIED_PHOTO']);
  });

  it('passes when the portrait is on the verified photo and policy trusts the liveness', () => {
    const check = livenessFaceCheck(input(face(true)), new EvidenceLedger(new Date()));
    expect(check?.status).toBe('passed');
    expect(check?.reasonCodes).toEqual([]);
  });
});

describe('the ID number given with an application', () => {
  const adapters = {
    registries: [],
    screening: new LocalSanctionsAdapter(async () => []),
    media: null,
    decisionModel: new DeterministicDecisionAdapter(),
    llm: new DeterministicModelAdapter(),
    deviceIp: new BuiltinDeviceIpAdapter(),
  };
  const idCheckFor = async (idNumber: string) => {
    const { checks } = await runDocumentSpecialist(
      {
        caseId: 'case_idnumber',
        tenantId: 'org_idnumber',
        subjectType: 'person',
        person: { fullName: 'Anna Maria Eriksson', dateOfBirth: '1974-08-12', nationality: 'UTO', idNumber },
        documents: [passportPage],
        policy: DEFAULT_KYC_POLICY,
        workflow: STARTER_KYC_WORKFLOW,
        now: new Date('2026-12-14T00:00:00Z'),
      },
      adapters,
      new EvidenceLedger(new Date('2026-12-14T00:00:00Z')),
    );
    return checks.find((c) => c.kind === 'id_document');
  };

  it('matches the document number or a national ID number in the MRZ', async () => {
    for (const idNumber of ['L898902C3', 'ZE184226B', 'ze 184226b']) {
      const check = await idCheckFor(idNumber);
      expect(check?.warnings.join(' ')).not.toMatch(/ID number given/);
      // The specimen still goes to a person, for being a specimen only.
      expect(check?.reasonCodes).toEqual(['DOCUMENT_SPECIMEN']);
    }
  });

  it('flags a number found nowhere on the document', async () => {
    const check = await idCheckFor('7408125800083');
    expect(check?.status).toBe('review');
    expect(check?.warnings.join(' ')).toMatch(/ID number given matches neither/);
    expect(check?.reasonCodes).toEqual(['DOCUMENT_SPECIMEN', 'ID_NUMBER_MISMATCH']);
  });
});
