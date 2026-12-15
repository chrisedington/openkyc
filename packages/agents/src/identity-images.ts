import type { SubmittedDocumentInput } from './types.ts';

export interface IdentityImages {
  /** The photo whose machine-readable zone the identity check reads. */
  mrz?: SubmittedDocumentInput;
  /** The photo whose printed portrait the selfie is compared with. */
  portrait?: SubmittedDocumentInput;
  /**
   * Whether the portrait is on the same photo as the MRZ that was checked. Only then does a face
   * match tie the selfie to the verified document: two separate photos could be of two documents.
   */
  portraitOnMrzImage: boolean;
}

const hasMrz = (d: SubmittedDocumentInput) => (d.reading?.mrzLines?.length ?? 0) > 0;
const hasPortrait = (d: SubmittedDocumentInput) => d.reading?.portraitFound === true;
const front = (d: SubmittedDocumentInput) => d.reading?.side !== 'back';

/**
 * Chooses the identity document photos the checks use, by one rule for both: the MRZ comes from a
 * photo that also shows the portrait when there is one (a passport photo page), and the portrait
 * comes from that same photo. Only when no such photo exists are they taken from separate photos,
 * and then `portraitOnMrzImage` is false so the face check goes to a person.
 */
export function identityImages(documents: SubmittedDocumentInput[]): IdentityImages {
  const ids = documents.filter((d) => d.kind === 'id_document');
  const both = ids.find((d) => hasMrz(d) && hasPortrait(d));
  if (both) return { mrz: both, portrait: both, portraitOnMrzImage: true };
  const portraits = ids.filter(hasPortrait);
  return {
    mrz: ids.find(hasMrz),
    portrait: portraits.find(front) ?? portraits[0],
    portraitOnMrzImage: false,
  };
}
