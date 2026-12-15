import type { WorkflowStepKind } from './workflow.ts';

/** Raise when the notice's wording changes in meaning, so older agreements say which one they were. */
export const CONSENT_NOTICE_VERSION = 2;

/** What the hosted flow tells a person before it takes anything from them. */
export interface ConsentNotice {
  version: number;
  title: string;
  lead: string;
  /** What the flow will ask for, one line each, in the order it asks. */
  collects: string[];
  paragraphs: string[];
  /** The sentence the person ticks to agree. */
  agreement: string;
  /** The business's own privacy policy, when it has given one: an https address. */
  privacyPolicy: string | null;
}

const COLLECTS: Partial<Record<WorkflowStepKind, string>> = {
  id_document: 'A photo of your identity document',
  liveness_selfie: 'A short guided selfie, of which one still for each head position is kept',
  proof_of_address: 'A document that shows your address',
  company_details: 'Your company’s details and who owns it',
  corporate_documents: 'Documents about your company',
  questionnaire: 'Answers to a few questions',
};

/**
 * The notice for one case, written from what its workflow does: every enabled step, not only the
 * ones the person sees. The server sends it to the
 * page and keeps a hash of exactly this text with the person's agreement.
 */
export function consentNotice(input: {
  business: string;
  subjectType: 'person' | 'business';
  steps: readonly WorkflowStepKind[];
  retentionDays: number;
  privacyPolicyUrl?: string | null;
}): ConsentNotice {
  const { business, steps } = input;
  const face = steps.includes('liveness_selfie');
  const collects = [...new Set(steps.map((kind) => COLLECTS[kind]).filter((line) => line !== undefined))];
  const company = input.subjectType === 'business';
  return {
    version: CONSENT_NOTICE_VERSION,
    title: 'Before you start',
    lead: `${business} uses this page to check ${company ? 'your company' : 'who you are'}. Here is what it asks for, and what happens to it.`,
    collects,
    paragraphs: [
      ...(face
        ? [
            'Your selfie is compared with the photo on your document. That comparison uses your face, which is biometric data, and only to check your identity. No template of your face is stored, and the selfie stills are deleted with your other files.',
          ]
        : []),
      ...(steps.includes('sanctions_screening') || steps.includes('adverse_media')
        ? ['The names you give are checked against sanctions lists and other public records.']
        : []),
      'When you send everything, the page also notes your IP address, browser and device, to spot fraud.',
      `The photos and files you send are deleted after ${input.retentionDays} days. The details read from them, the result of each check and the decision stay with ${business} as its record of the check.`,
      'Nothing is sent until you choose to send it, and you can stop at any time.',
    ],
    agreement: face
      ? `I agree that ${business} may use what I send, including my face, to verify my identity.`
      : `I agree that ${business} may use what I send to verify ${company ? 'my company' : 'my identity'}.`,
    privacyPolicy: input.privacyPolicyUrl ?? null,
  };
}
