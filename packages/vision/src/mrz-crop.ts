import sharp from 'sharp';

export interface Rect {
  left: number;
  top: number;
  width: number;
  height: number;
}

/** Wide enough for OCR to read every character of a 44-character line. */
const READ_WIDTH = 1800;

/**
 * Cuts the zone out of a page, then turns it level and enlarges it for reading. Sharp applies an
 * angle to the whole image before any cut made in the same pipeline, whatever the call order, so
 * the cut is made first, in a pipeline of its own. Returns null when no part of the rectangle lies
 * on the page.
 */
export async function straightenedCrop(
  page: { data: Buffer; width: number; height: number },
  rect: Rect,
  angle: number,
): Promise<Buffer | null> {
  const left = Math.max(0, Math.round(rect.left));
  const top = Math.max(0, Math.round(rect.top));
  const width = Math.min(page.width - left, Math.round(rect.width + Math.min(0, rect.left)));
  const height = Math.min(page.height - top, Math.round(rect.height + Math.min(0, rect.top)));
  if (width < 1 || height < 1) return null;
  const cut = await sharp(page.data).extract({ left, top, width, height }).toBuffer();
  return sharp(cut)
    .rotate(angle, { background: '#fff' })
    .resize({ width: READ_WIDTH })
    .normalise()
    .sharpen()
    .toBuffer();
}
