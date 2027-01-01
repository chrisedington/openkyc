import { z } from 'zod';

/**
 * Why a check did not pass, for API clients to act on without reading the prose. Each code names
 * a finding, not a status: the check's status says what happens next. Codes are part of the API:
 * never rename or reuse one; add a new code instead.
 */
export const CHECK_REASON_CODES = {
  DOCUMENT_NOT_READ: 'The server has not read the uploaded identity document, so nothing on it was checked.',
  DOCUMENT_READER_UNAVAILABLE:
    'The server could not read the document because its document reading models are not available.',
  DOCUMENT_DATA_NOT_FOUND: 'No machine-readable zone or supported ID barcode was found on the document.',
  DOCUMENT_PHOTO_QUALITY_POOR:
    'The photo of the document is blurred, dark, has glare or is too small to read reliably.',
  MRZ_CHECK_DIGITS_INVALID:
    'The check digits in the machine-readable zone do not add up, so it may have been misread or altered.',
  DOCUMENT_EXPIRED: 'The identity document is past its expiry date.',
  DOCUMENT_SPECIMEN: 'The document is a specimen or sample, not one issued to a real person.',
  DOCUMENT_TAMPERING_SUSPECTED: 'The document shows signs that it may have been edited or tampered with.',
  APPLICANT_DETAILS_MISSING: 'The application has no personal details to compare the document with.',
  NAME_MISMATCH: 'The name on the document does not match the name in the application.',
  DATE_OF_BIRTH_MISMATCH: 'The date of birth on the document does not match the one in the application.',
  NATIONALITY_MISMATCH: 'The nationality on the document does not match the one in the application.',
  ISSUING_COUNTRY_MISMATCH:
    'The document was issued by a different country from the one the application named.',
  ID_NUMBER_MISMATCH: 'The ID number in the application does not appear on the document.',
  ID_NUMBER_INVALID: 'The ID number on the document is not valid: its date, format or check digit is wrong.',
  ID_BARCODES_DISAGREE: 'The barcodes on the document carry different ID numbers.',
  ID_CARD_FRONT_NOT_VERIFIED:
    'Only the barcode on the back of the ID card was checked automatically; a person must check the front and its portrait.',

  SELFIE_NOT_VERIFIED:
    'A selfie was submitted but the server did not check it, so neither liveness nor face match ran.',
  LIVENESS_FAILED: 'The liveness challenge failed.',
  LIVENESS_NOT_RUN:
    'The liveness challenge did not produce a result: the applicant did not finish it, or the server could not run it.',
  LIVENESS_METHOD_NOT_ACCEPTED:
    'The workspace policy does not accept the liveness method used without a person confirming the selfie.',
  FACE_NOT_COMPARED:
    'The selfie was not compared with the document portrait, for example because no face was found in one of them.',
  FACE_MISMATCH: 'The selfie does not match the portrait on the identity document.',
  FACE_MATCH_UNCERTAIN:
    'The selfie may match the document portrait, but not closely enough to decide without a person.',
  PORTRAIT_NOT_ON_VERIFIED_PHOTO:
    'The portrait compared with the selfie is on a different photo from the document data that was verified.',

  PROOF_OF_ADDRESS_NOT_READ:
    'The proof of address was not read automatically, for example because it is a photo or a PDF without text, so a person checks the name, address and date.',
  PROOF_OF_ADDRESS_NAME_NOT_FOUND: "The proof of address does not state the applicant's name.",
  PROOF_OF_ADDRESS_ADDRESS_NOT_FOUND:
    "The proof of address does not state the address the business sent, next to the applicant's name.",
  PROOF_OF_ADDRESS_NO_DECLARED_ADDRESS:
    'The business sent no address with the case, so the address on the proof of address was not compared.',
  PROOF_OF_ADDRESS_TOO_OLD: 'The newest date on the proof of address is older than the policy allows.',
  PROOF_OF_ADDRESS_DATE_NOT_FOUND: 'No date up to the day it was sent was found on the proof of address.',
  PROOF_OF_ADDRESS_NOT_ACCEPTED:
    'The proof of address states the name, the address and a recent date, but the workspace policy does not accept it without a person confirming it looks genuine.',

  POSSIBLE_SANCTIONS_MATCH: 'A screened name may match an entry on a sanctions list.',
  POSSIBLE_PEP_MATCH: 'A screened name may match a politically exposed person.',
  POSSIBLE_WATCHLIST_MATCH: 'A screened name may match an entry on a watchlist.',
  ADVERSE_MEDIA_FOUND: 'Published media that may link the subject to financial crime was found.',
  NO_NAME_TO_SCREEN: 'There was no name to screen.',
  SCREENING_CREDITS_EXHAUSTED: 'The screening provider ran out of credits before all names could be checked.',

  COMPANY_NOT_FOUND: 'No registry record was found for the company.',
  COMPANY_NAME_MISMATCH: 'The legal name in the registry record differs from the name in the application.',
  COMPANY_NAME_NOT_RETURNED:
    'The registry record did not return a company name to compare with the application.',
  COMPANY_NOT_ACTIVE:
    'The registry lists the company as not active, for example dissolved or in liquidation.',
  NO_DIRECTORS_LISTED: 'The registry record lists no directors or officers.',
  BENEFICIAL_OWNER_NOT_RESOLVED:
    "No person was found owning at or above the policy's beneficial ownership threshold.",
  BUSINESS_ACTIVITY_MISMATCH:
    "The company's website does not clearly match the business activity it declared.",
  PROHIBITED_ACTIVITY_SUSPECTED:
    "The company's website suggests an activity that may be prohibited or high risk.",
  WEBSITE_NOT_RETRIEVED:
    "No text could be read from the company's website, so its activity was not compared.",

  QUESTIONNAIRE_INCOMPLETE: 'Required questionnaire answers are missing.',
  QUESTIONNAIRE_RULE_TRIGGERED: "An answer triggered one of the questionnaire's risk rules.",

  IP_VPN_OR_PROXY: 'The connection came through a VPN, proxy or Tor.',
  IP_DATA_CENTER:
    'The IP address belongs to a hosting provider or data centre, not a home or mobile network.',
  AUTOMATED_BROWSER: 'The browser appears to be automated or headless.',
  IP_FAR_FROM_DOCUMENT_COUNTRY: 'The IP address is far from the country that issued the identity document.',
  IP_FAR_FROM_ADDRESS: 'The IP address is far from the address given in the application.',
  DEVICE_SEEN_ON_OTHER_CASES: 'The same device was used on other cases in this workspace.',
  IP_SEEN_ON_OTHER_CASES: 'The same public IP address was used on several other cases in this workspace.',
  DEVICE_IP_SIGNAL_FLAGGED:
    "The device and IP provider flagged a signal that has no more specific code; the check's warnings describe it.",

  RECORD_NOT_CONFIRMED: "A record source did not confirm the person's details: it found no matching record.",
  RECORD_PARTIAL_MATCH: "A record source confirmed only some of the person's details.",
  RECORD_INCONCLUSIVE: 'A record source could not say whether the details match.',
  RECORD_SOURCE_UNAVAILABLE:
    'A record source did not answer or refused the request, so its check is incomplete.',
  RECORD_DETAILS_MISSING: 'The case lacks a detail a record source needs, so that source was not asked.',
  RECORD_NOT_COVERED: "No record check that is on covers the person's country.",
  RECORD_CONSENT_REQUIRED:
    'The case has no agreement to a notice covering record checks, so the provider was not asked.',

  PROVIDER_NOT_CONFIGURED: 'No data source is set up for this check, so it did not run.',
  PROVIDER_UNREACHABLE:
    'A data source this check depends on could not be reached, so the check did not complete.',
  DECISION_MODEL_UNAVAILABLE:
    'A decision model this check asks did not answer or is not set up, so a person makes the judgment it would have made.',
} as const;

export type CheckReasonCode = keyof typeof CHECK_REASON_CODES;

/** Resolving a possible match cannot finish a lookup that never ran. */
export function hasUnscreenedNames(reasonCodes: readonly string[]): boolean {
  return reasonCodes.some(
    (code) =>
      code === 'NO_NAME_TO_SCREEN' ||
      code === 'PROVIDER_NOT_CONFIGURED' ||
      code === 'PROVIDER_UNREACHABLE' ||
      code === 'SCREENING_CREDITS_EXHAUSTED',
  );
}

export const isCheckReasonCode = (v: unknown): v is CheckReasonCode =>
  typeof v === 'string' && Object.hasOwn(CHECK_REASON_CODES, v);

export const CheckReasonCodeSchema = z.enum(
  Object.keys(CHECK_REASON_CODES) as [CheckReasonCode, ...CheckReasonCode[]],
);
