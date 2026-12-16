/** A line of text as OCR found it on a page: what it read, how sure it was, and where it is. */
export interface PageLine {
  text: string;
  confidence: number;
  bbox: { x0: number; y0: number; x1: number; y1: number };
}

/** Shorter than any MRZ line, even read with a few characters missing. */
const MIN_LENGTH = 25;
/** Below this, OCR is guessing, as it does over a photo or a pattern. */
const MIN_CONFIDENCE = 50;
/** A line of 25 or more characters runs across the page: read upright, it is far wider than tall. */
const MIN_WIDTH_PER_HEIGHT = 5;

const compact = (line: PageLine) => line.text.replace(/\s/g, '');
const fillers = (line: PageLine) => (compact(line).match(/</g) ?? []).length;
const height = (line: PageLine) => line.bbox.y1 - line.bbox.y0;
const width = (line: PageLine) => line.bbox.x1 - line.bbox.x0;
const middle = (line: PageLine) => (line.bbox.y0 + line.bbox.y1) / 2;

/** The next line of a zone: a line or two below or above, and lined up with it. */
function beside(line: PageLine, of: PageLine): boolean {
  const overlap = Math.min(line.bbox.x1, of.bbox.x1) - Math.max(line.bbox.x0, of.bbox.x0);
  return Math.abs(middle(line) - middle(of)) <= 3 * height(of) && overlap >= 0.6 * width(of);
}

/**
 * Finds the machine-readable zone among the lines read from a page, top to bottom. A line with
 * filler characters anchors it: every zone has one, because the name line separates names with
 * them. The lines beside it belong to the zone even with no fillers of their own, as the second
 * line of a passport whose optional field holds a personal number has one or none. Long text
 * elsewhere on the page is left out, and so is text OCR read across lines running down the page.
 */
export function mrzZoneLines<T extends PageLine>(lines: T[]): T[] {
  const long = lines.filter(
    (line) => compact(line).length >= MIN_LENGTH && width(line) >= MIN_WIDTH_PER_HEIGHT * height(line),
  );
  const zone = long.filter((line) => fillers(line) >= 2);
  if (zone.length === 0) return [];
  for (let grew = true; grew;) {
    grew = false;
    for (const line of long) {
      if (zone.includes(line) || line.confidence < MIN_CONFIDENCE) continue;
      if (zone.some((member) => beside(line, member))) {
        zone.push(line);
        grew = true;
      }
    }
  }
  return zone.toSorted((a, b) => a.bbox.y0 - b.bbox.y0);
}
