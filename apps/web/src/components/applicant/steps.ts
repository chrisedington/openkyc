import type { WorkflowStep } from '@openkyc/core/browser';
import type { UploadCounts } from './KycSteps.tsx';
import type { LivenessProgress } from './LivenessCapture.tsx';

export interface ApplicantProgress {
  uploads: UploadCounts;
  liveness: LivenessProgress;
  questionnaire: boolean;
}

/** What each step asks of the person, in their terms, and a few words for a checklist. */
export const STEP_COPY: Partial<
  Record<WorkflowStep['kind'], { title: string; lead: string; short: string }>
> = {
  id_document: {
    title: 'Photograph your ID',
    lead: 'We check it is genuine and matches the details you gave.',
    short: 'Photo of your ID',
  },
  liveness_selfie: {
    title: 'Take a selfie',
    lead: 'So we can match your face to your ID.',
    short: 'Selfie',
  },
  proof_of_address: {
    title: 'Confirm your address',
    lead: 'A document that shows where you live.',
    short: 'Proof of address',
  },
  company_details: {
    title: 'About the company',
    lead: 'We look it up in the official registry.',
    short: 'Company details',
  },
  registry_ownership: {
    title: 'Who owns the company',
    lead: 'Check what the registry says.',
    short: 'Owners',
  },
  corporate_documents: {
    title: 'Company documents',
    lead: 'The certificate from the registry.',
    short: 'Company documents',
  },
  questionnaire: {
    title: 'A few questions',
    lead: 'About how you’ll use the account.',
    short: 'A few questions',
  },
};

/**
 * What a step waits for before the flow can go on, said where the button will be. Only steps
 * with something to send have one; the others can always go on.
 */
export const WAITING_FOR: Partial<Record<WorkflowStep['kind'], string>> = {
  id_document: 'Add a photo of your ID to continue.',
  liveness_selfie: 'Finish the selfie to continue.',
  proof_of_address: 'Add your document to continue.',
  corporate_documents: 'Add the certificate to continue.',
};

/** Steps that need a camera, which a phone does better than a computer. */
export const CAMERA_STEPS: ReadonlySet<WorkflowStep['kind']> = new Set(['id_document', 'liveness_selfie']);

/** Whether the person has done what a step asks. Steps with nothing to send count as done. */
export function stepDone(kind: WorkflowStep['kind'], progress: ApplicantProgress): boolean {
  if (kind === 'id_document') return progress.uploads.id_front > 0;
  if (kind === 'liveness_selfie') return progress.liveness.settled;
  if (kind === 'proof_of_address') return progress.uploads.proof_of_address > 0;
  if (kind === 'corporate_documents') return progress.uploads.corporate_document > 0;
  if (kind === 'questionnaire') return progress.questionnaire;
  return true;
}
