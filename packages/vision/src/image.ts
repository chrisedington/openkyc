import sharp from 'sharp';

/** Decoded pixels in RGB order, 3 bytes per pixel, rows top to bottom. */
export interface RgbImage {
  data: Uint8Array;
  width: number;
  height: number;
}

declare const normalised: unique symbol;
/**
 * A JPEG that `normaliseUpload` produced: checked, upright, at most 2400 pixels on a side, with
 * metadata and trailing bytes removed. The decoders that read documents accept only this type,
 * so untrusted bytes never reach them directly.
 */
export type NormalisedImage = Buffer & { readonly [normalised]: true };

export class ImageRejected extends Error {
  constructor(
    readonly code: 'unsupported_type' | 'too_large' | 'too_small' | 'undecodable',
    message: string,
  ) {
    super(message);
  }
}

const MAX_INPUT_PIXELS = 40_000_000;
const MIN_SIDE = 320;

/**
 * JPEG, PNG and WebP, recognised by their first bytes rather than a declared type. HEIC is not
 * accepted: the prebuilt image library cannot decode it. Browsers convert camera captures and
 * photo-library picks to JPEG before upload.
 */
export function sniffImageType(bytes: Uint8Array): 'jpeg' | 'png' | 'webp' | null {
  const b = bytes;
  if (b.length < 12) return null;
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'jpeg';
  if (b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return 'png';
  const ascii = (from: number, to: number) => String.fromCharCode(...b.subarray(from, to));
  if (ascii(0, 4) === 'RIFF' && ascii(8, 12) === 'WEBP') return 'webp';
  return null;
}

/**
 * Turns an uploaded image into a clean JPEG: checks it is really an image, rotates it upright
 * from its EXIF orientation, caps its size, and re-encodes it, which drops EXIF, GPS and any
 * bytes appended after the image.
 */
export async function normaliseUpload(
  bytes: Uint8Array,
  options: { maxSide?: number } = {},
): Promise<{ jpeg: NormalisedImage; width: number; height: number }> {
  if (!sniffImageType(bytes)) {
    throw new ImageRejected('unsupported_type', 'Upload a photo in JPEG, PNG or WebP format.');
  }
  try {
    const maxSide = options.maxSide ?? 2400;
    const { data, info } = await sharp(bytes, { limitInputPixels: MAX_INPUT_PIXELS, failOn: 'error' })
      .rotate()
      .resize({ width: maxSide, height: maxSide, fit: 'inside', withoutEnlargement: true })
      .jpeg({ quality: 90, mozjpeg: true })
      .toBuffer({ resolveWithObject: true });
    if (Math.min(info.width, info.height) < MIN_SIDE) {
      throw new ImageRejected(
        'too_small',
        'That photo is too small to read. Try again closer to the document.',
      );
    }
    return { jpeg: data as NormalisedImage, width: info.width, height: info.height };
  } catch (error) {
    if (error instanceof ImageRejected) throw error;
    const message = error instanceof Error ? error.message : '';
    if (/pixel limit/i.test(message)) {
      throw new ImageRejected('too_large', 'That photo is larger than we can process.');
    }
    throw new ImageRejected('undecodable', 'That file could not be read as a photo.');
  }
}

export async function decodeRgb(bytes: Uint8Array): Promise<RgbImage> {
  const { data, info } = await sharp(bytes, { limitInputPixels: MAX_INPUT_PIXELS, failOn: 'error' })
    .rotate()
    .removeAlpha()
    .toColourspace('srgb')
    .raw()
    .toBuffer({ resolveWithObject: true });
  return { data: new Uint8Array(data), width: info.width, height: info.height };
}

export async function resizeRgb(image: RgbImage, width: number, height: number): Promise<Uint8Array> {
  const out = await sharp(Buffer.from(image.data), {
    raw: { width: image.width, height: image.height, channels: 3 },
  })
    .resize(width, height, { fit: 'fill' })
    .raw()
    .toBuffer();
  return new Uint8Array(out);
}

/** Bilinear sample of one channel at a fractional position, clamped to the image edge. */
export function sampleChannel(image: RgbImage, x: number, y: number, channel: number): number {
  const x0 = Math.floor(x);
  const y0 = Math.floor(y);
  const fx = x - x0;
  const fy = y - y0;
  const at = (xx: number, yy: number) => {
    const cx = Math.min(image.width - 1, Math.max(0, xx));
    const cy = Math.min(image.height - 1, Math.max(0, yy));
    return image.data[(cy * image.width + cx) * 3 + channel]!;
  };
  return (
    (at(x0, y0) * (1 - fx) + at(x0 + 1, y0) * fx) * (1 - fy) +
    (at(x0, y0 + 1) * (1 - fx) + at(x0 + 1, y0 + 1) * fx) * fy
  );
}
