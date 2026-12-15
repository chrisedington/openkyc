import sharp from 'sharp';

/** The largest logo file accepted before it is re-encoded. */
export const LOGO_MAX_INPUT_BYTES = 2 * 1024 * 1024;
const LOGO_EDGE = 256;
const LOGO_FORMATS = new Set(['png', 'jpeg', 'webp']);

/**
 * A workspace logo as the server keeps it: decoded and drawn again as a PNG at most 256 pixels on a
 * side, so whatever was uploaded (metadata, extra chunks, a script disguised as an image) is gone,
 * and transparency is kept. Anything that is not a PNG, JPEG or WebP image is refused.
 */
export async function normalizeLogo(
  input: Buffer,
): Promise<{ png: Buffer; width: number; height: number } | null> {
  try {
    const image = sharp(input, { failOn: 'error', limitInputPixels: 40_000_000 });
    const { format } = await image.metadata();
    if (!format || !LOGO_FORMATS.has(format)) return null;
    const { data, info } = await image
      .rotate()
      .resize(LOGO_EDGE, LOGO_EDGE, { fit: 'inside', withoutEnlargement: true })
      .png({ compressionLevel: 9 })
      .toBuffer({ resolveWithObject: true });
    return { png: data, width: info.width, height: info.height };
  } catch {
    return null;
  }
}
