import type { CheckReasonCode } from './reason-codes.ts';

/** A few words for each reason code, for places a sentence does not fit, such as a queue row. */
export const CHECK_REASON_LABELS: Readonly<Record<CheckReasonCode, string>> = {
  DOCUMENT_NOT_READ: 'Document not read',
  DOCUMENT_READER_UNAVAILABLE: 'Document reader off',
  DOCUMENT_DATA_NOT_FOUND: 'No MRZ or barcode',
  DOCUMENT_PHOTO_QUALITY_POOR: 'Poor photo',
  MRZ_CHECK_DIGITS_INVALID: 'Check digits fail',
  DOCUMENT_EXPIRED: 'Document expired',
  DOCUMENT_SPECIMEN: 'Specimen document',
  DOCUMENT_TAMPERING_SUSPECTED: 'Possible tampering',
  APPLICANT_DETAILS_MISSING: 'No details to compare',
  NAME_MISMATCH: 'Name differs',
  DATE_OF_BIRTH_MISMATCH: 'Birth date differs',
  NATIONALITY_MISMATCH: 'Nationality differs',
  ISSUING_COUNTRY_MISMATCH: 'Issuer differs',
  ID_NUMBER_MISMATCH: 'ID number differs',
  ID_NUMBER_INVALID: 'Invalid ID number',
  ID_BARCODES_DISAGREE: 'Barcodes disagree',
  ID_CARD_FRONT_NOT_VERIFIED: 'Card front unchecked',
  SELFIE_NOT_VERIFIED: 'Selfie unchecked',
  LIVENESS_FAILED: 'Liveness failed',
  LIVENESS_NOT_RUN: 'No liveness result',
  LIVENESS_METHOD_NOT_ACCEPTED: 'Confirm liveness',
  FACE_NOT_COMPARED: 'Face not compared',
  FACE_MISMATCH: 'Face mismatch',
  FACE_MATCH_UNCERTAIN: 'Face match unsure',
  PORTRAIT_NOT_ON_VERIFIED_PHOTO: 'Portrait on other photo',
  PROOF_OF_ADDRESS_NOT_READ: 'Check address proof',
  PROOF_OF_ADDRESS_NAME_NOT_FOUND: 'Name not on proof',
  PROOF_OF_ADDRESS_ADDRESS_NOT_FOUND: 'Address not on proof',
  PROOF_OF_ADDRESS_NO_DECLARED_ADDRESS: 'No address to compare',
  PROOF_OF_ADDRESS_TOO_OLD: 'Address proof too old',
  PROOF_OF_ADDRESS_DATE_NOT_FOUND: 'Address proof undated',
  PROOF_OF_ADDRESS_NOT_ACCEPTED: 'Confirm address proof',
  POSSIBLE_SANCTIONS_MATCH: 'Sanctions match?',
  POSSIBLE_PEP_MATCH: 'PEP match?',
  POSSIBLE_WATCHLIST_MATCH: 'Watchlist match?',
  ADVERSE_MEDIA_FOUND: 'Adverse media',
  RECORD_NOT_CONFIRMED: 'Record not found',
  RECORD_PARTIAL_MATCH: 'Record partly matches',
  RECORD_INCONCLUSIVE: 'Record unclear',
  RECORD_SOURCE_UNAVAILABLE: 'Record source failed',
  RECORD_DETAILS_MISSING: 'Details missing',
  RECORD_NOT_COVERED: 'Country not covered',
  RECORD_CONSENT_REQUIRED: 'Agreement required',
  NO_NAME_TO_SCREEN: 'Nothing screened',
  SCREENING_CREDITS_EXHAUSTED: 'No screening credits',
  COMPANY_NOT_FOUND: 'Company not found',
  COMPANY_NAME_MISMATCH: 'Registry name differs',
  COMPANY_NAME_NOT_RETURNED: 'Registry name missing',
  COMPANY_NOT_ACTIVE: 'Company not active',
  NO_DIRECTORS_LISTED: 'No directors listed',
  BENEFICIAL_OWNER_NOT_RESOLVED: 'Owners unresolved',
  BUSINESS_ACTIVITY_MISMATCH: 'Activity differs',
  PROHIBITED_ACTIVITY_SUSPECTED: 'Prohibited activity?',
  WEBSITE_NOT_RETRIEVED: 'Website unread',
  QUESTIONNAIRE_INCOMPLETE: 'Answers missing',
  QUESTIONNAIRE_RULE_TRIGGERED: 'Answer flagged',
  IP_VPN_OR_PROXY: 'VPN or proxy',
  IP_DATA_CENTER: 'Data centre IP',
  AUTOMATED_BROWSER: 'Automated browser',
  IP_FAR_FROM_DOCUMENT_COUNTRY: 'IP far from issuer',
  IP_FAR_FROM_ADDRESS: 'IP far from address',
  DEVICE_SEEN_ON_OTHER_CASES: 'Device reused',
  IP_SEEN_ON_OTHER_CASES: 'IP reused',
  DEVICE_IP_SIGNAL_FLAGGED: 'Device flagged',
  PROVIDER_NOT_CONFIGURED: 'Source not set up',
  PROVIDER_UNREACHABLE: 'Source unreachable',
  DECISION_MODEL_UNAVAILABLE: 'Model did not answer',
};

/**
 * Findings that point at fraud or a listed person rather than at a check that could not finish.
 * A queue shows these first.
 */
export const SERIOUS_REASON_CODES: ReadonlySet<CheckReasonCode> = new Set<CheckReasonCode>([
  'DOCUMENT_TAMPERING_SUSPECTED',
  'DOCUMENT_SPECIMEN',
  'DOCUMENT_EXPIRED',
  'MRZ_CHECK_DIGITS_INVALID',
  'NAME_MISMATCH',
  'DATE_OF_BIRTH_MISMATCH',
  'ID_NUMBER_INVALID',
  'ID_BARCODES_DISAGREE',
  'LIVENESS_FAILED',
  'FACE_MISMATCH',
  'POSSIBLE_SANCTIONS_MATCH',
  'POSSIBLE_PEP_MATCH',
  'POSSIBLE_WATCHLIST_MATCH',
  'ADVERSE_MEDIA_FOUND',
  'COMPANY_NAME_MISMATCH',
  'COMPANY_NOT_ACTIVE',
  'PROHIBITED_ACTIVITY_SUSPECTED',
  'AUTOMATED_BROWSER',
]);

const DECLARED_ORDER = new Map(Object.keys(CHECK_REASON_LABELS).map((code, i) => [code, i]));

const rank = (code: CheckReasonCode) =>
  (SERIOUS_REASON_CODES.has(code) ? 0 : 1000) + (DECLARED_ORDER.get(code) ?? 999);

/** Distinct codes, serious ones first, then in the order the codes are declared. */
export function sortReasonCodes(codes: Iterable<CheckReasonCode>): CheckReasonCode[] {
  return [...new Set(codes)].toSorted((a, b) => rank(a) - rank(b));
}
