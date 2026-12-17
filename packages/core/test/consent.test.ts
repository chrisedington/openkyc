import { describe, expect, it } from 'vitest';
import {
  CONSENT_NOTICE_VERSION,
  WORKFLOW_STEP_KINDS,
  consentNotice,
  consentNoticeSha256,
} from '../src/index.ts';

/**
 * The notice's hash for each version, with every step on. Changing the wording changes it and fails
 * the test below: raise CONSENT_NOTICE_VERSION and add its hashes here. Never edit an old entry, so
 * agreements already recorded still name the notice they were.
 */
const PINNED: Record<number, { person: string; business: string }> = {
  1: {
    person: '09cd2ada1c56ad3f803bc10f4f475f7886da71dd3b30e65f50a588d9a6b18dd5',
    business: '3d7b1fff9478db313512bec0785599a4db84fe417b7f384a0e3a7d494de8e98a',
  },
  // Adds the business's privacy policy link.
  2: {
    person: '7e29c4398785dca68a0037812ff325bc7872ccdf171ec53f3cc43769afb502f1',
    business: '88e38e4026457bb7c737d9bced5423305e013a719ffbefabdcdf838d33998ba7',
  },
  // Shorter title, lead and list, shown in layers; the face paragraph says one still is kept per pose.
  3: {
    person: '9135dd5d1e448c4837d2155b40aae310da47336870e0c28bcd7c15be28097a65',
    business: '2db3136a79bfd1a083d208fa703bf35e49dab859690adad89feaa6989a878b3c',
  },
  // Still frames are kept, without a count: a retry keeps its own as well.
  4: {
    person: 'a5971ae08c079462a14747d131c54e485db3c062ca9068fcc8952fe8f00c94e9',
    business: 'e7fecdb6e5029b4f15395c083c551b87c1137b9818e67f62755c8cd4cfe9c711',
  },
  // A person's flow with the records check says their details may be checked against records.
  5: {
    person: '4cb24ae15c1a52b4bb06d7ab709ff3b389aec3d01a4f8f765ca5041ef3470933',
    business: '1d840a0b6493e1ffd6ab6d9e9244bf7205b70a2dd0604e35d83fdfb40c42935d',
  },
};

const hashOf = (subjectType: 'person' | 'business') =>
  consentNoticeSha256(
    consentNotice({
      business: 'Acme Pay',
      subjectType,
      steps: WORKFLOW_STEP_KINDS,
      retentionDays: 90,
      privacyPolicyUrl: 'https://acme-pay.example.com/privacy',
    }),
  );

describe('consent notice', () => {
  it('changes its wording only with a new version', () => {
    expect({ person: hashOf('person'), business: hashOf('business') }).toEqual(
      PINNED[CONSENT_NOTICE_VERSION],
    );
  });

  it('lists the home address first only when the flow will ask for it', () => {
    const base = {
      business: 'Acme Pay',
      subjectType: 'person' as const,
      steps: ['proof_of_address' as const],
      retentionDays: 30,
    };
    expect(consentNotice({ ...base, asksAddress: true }).collects).toEqual([
      'Your home address',
      'Proof of your address',
    ]);
    expect(consentNotice(base).collects).toEqual(['Proof of your address']);
  });

  it('links the business’s privacy policy only when it gave one', () => {
    const base = {
      business: 'Acme Pay',
      subjectType: 'person' as const,
      steps: ['id_document' as const],
      retentionDays: 30,
    };
    expect(consentNotice(base).privacyPolicy).toBeNull();
    expect(
      consentNotice({ ...base, privacyPolicyUrl: 'https://acme-pay.example.com/privacy' }).privacyPolicy,
    ).toBe('https://acme-pay.example.com/privacy');
  });

  it('mentions the face only when the workflow takes a selfie', () => {
    const company = consentNotice({
      business: 'Acme Pay',
      subjectType: 'business',
      steps: ['company_details', 'registry_ownership', 'corporate_documents', 'questionnaire'],
      retentionDays: 30,
    });
    expect(company.lead).toContain('your company');
    expect(company.collects).toEqual([
      'Your company’s details and who owns it',
      'Documents about your company',
      'Answers to a few questions',
    ]);
    expect(company.paragraphs.join(' ')).not.toMatch(/biometric|face|sanctions/);
    expect(company.paragraphs.join(' ')).toContain('IP address');
    expect(company.paragraphs.join(' ')).toContain('deleted after 30 days');
    expect(company.agreement).toBe('I agree that Acme Pay may use what I send to verify my company.');

    const person = consentNotice({
      business: 'Acme Pay',
      subjectType: 'person',
      steps: ['id_document', 'liveness_selfie', 'sanctions_screening'],
      retentionDays: 90,
    });
    expect(person.paragraphs[0]).toMatch(/biometric data/);
    expect(person.agreement).toContain('including my face');
    expect(person.paragraphs.join(' ')).toContain('sanctions lists');
  });
});
