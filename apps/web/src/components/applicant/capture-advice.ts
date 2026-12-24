export interface Feedback {
  readable: boolean;
  problems: string[];
  /** What the server found on an identity document photo; null when it did not look. */
  found: { mrz: boolean; barcode: boolean; portrait: boolean } | null;
}

/** What a photo must show for this side of this document to be checkable. */
export type DocumentExpectation = 'mrz' | 'portrait' | 'code';

const MISSING_COPY: Record<DocumentExpectation, string> = {
  mrz: 'We couldn’t read the two lines of code at the bottom of the page. Make sure they are in view and sharp.',
  portrait: 'We couldn’t find your photo on the card. Make sure the front of the card is in view.',
  code: 'We couldn’t read the barcode or the lines of code. Make sure they are in view and sharp.',
};

const PROBLEM_COPY: Record<string, string> = {
  blurry: 'It looks blurry. Hold steady and let the camera focus.',
  too_dark: 'It is too dark. Move somewhere brighter.',
  too_bright: 'It is too bright. Move out of direct light.',
  glare: 'There is glare on it. Tilt it away from the light.',
  low_resolution: 'It is too small. Move closer so the document fills the photo.',
};

/** The advice for a photo, or none when it can be checked. */
export function adviceFor(feedback: Feedback, expects: DocumentExpectation | undefined): string[] {
  // A problem this page has no words for is still a problem: say so rather than show its code.
  const problems = feedback.problems.map(
    (p) => PROBLEM_COPY[p] ?? 'It is hard to read. Try again in better light.',
  );
  const found = feedback.found;
  const missing =
    expects && found
      ? expects === 'mrz'
        ? !found.mrz
        : expects === 'portrait'
          ? !found.portrait
          : !found.mrz && !found.barcode
      : false;
  if (missing && expects) return [...new Set([...problems, MISSING_COPY[expects]])];
  if (problems.length > 0) return [...new Set(problems)];
  return feedback.readable
    ? []
    : ['We could not find the document in this photo. Make sure all of it is in view, flat and in focus.'];
}

/** The most the server takes in one file; anything larger is refused before it is sent. */
export const MAX_UPLOAD_BYTES = 12 * 1024 * 1024;

export const TOO_LARGE = 'That file is over 12 MB. Choose a smaller one, or take a photo of it instead.';

/** Why a file cannot be sent at all, or null when it can be tried. */
export function refusalOf(file: File, acceptPdf: boolean): string | null {
  const isImage = file.type.startsWith('image/');
  const isPdf = file.type === 'application/pdf';
  // A file the browser cannot name the type of is left for the server to judge.
  if (file.type !== '' && !isImage && !(acceptPdf && isPdf)) {
    return acceptPdf
      ? 'That file is not a photo or a PDF. Choose a photo or a PDF.'
      : 'That file is not a photo. Take a photo, or choose a JPEG or PNG.';
  }
  if (file.size === 0) return 'That file is empty. Choose another one.';
  // Photos are made smaller before they go, so only other files are measured as they are.
  if (!isImage && file.size > MAX_UPLOAD_BYTES) return TOO_LARGE;
  return null;
}
