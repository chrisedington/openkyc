import type { RgbImage } from './image.ts';

export interface ImageQuality {
  /** Variance of the Laplacian on a grey copy; low means out of focus or motion blurred. */
  sharpness: number;
  /** Mean luminance, 0–255. */
  brightness: number;
  /** Share of pixels blown out to near white, usually reflections on a laminated card. */
  glare: number;
  shortSide: number;
}

export type QualityProblem = 'blurry' | 'too_dark' | 'too_bright' | 'glare' | 'low_resolution';

/** Thresholds are deliberately loose: they catch unusable photos, and anything borderline goes to a person. */
const LIMITS = { minSharpness: 60, minBrightness: 45, maxBrightness: 225, maxGlare: 0.08, minShortSide: 480 };

/** Measures on a copy at most 800 pixels wide, so the numbers do not depend on camera resolution. */
export function measureQuality(
  image: RgbImage,
  region?: { x: number; y: number; w: number; h: number },
): ImageQuality {
  const x0 = Math.max(0, Math.floor(region?.x ?? 0));
  const y0 = Math.max(0, Math.floor(region?.y ?? 0));
  const x1 = Math.min(image.width, Math.ceil(region ? region.x + region.w : image.width));
  const y1 = Math.min(image.height, Math.ceil(region ? region.y + region.h : image.height));
  const step = Math.max(1, Math.round((x1 - x0) / 800));
  const w = Math.floor((x1 - x0) / step);
  const h = Math.floor((y1 - y0) / step);

  const grey = new Float32Array(w * h);
  let sum = 0;
  let blown = 0;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = ((y0 + y * step) * image.width + (x0 + x * step)) * 3;
      const r = image.data[i]!;
      const g = image.data[i + 1]!;
      const b = image.data[i + 2]!;
      const lum = 0.299 * r + 0.587 * g + 0.114 * b;
      grey[y * w + x] = lum;
      sum += lum;
      if (r > 245 && g > 245 && b > 245) blown++;
    }
  }

  let lapSum = 0;
  let lapSq = 0;
  let n = 0;
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      const c = y * w + x;
      const lap = grey[c - w]! + grey[c + w]! + grey[c - 1]! + grey[c + 1]! - 4 * grey[c]!;
      lapSum += lap;
      lapSq += lap * lap;
      n++;
    }
  }
  const mean = n ? lapSum / n : 0;
  return {
    sharpness: n ? lapSq / n - mean * mean : 0,
    brightness: w * h ? sum / (w * h) : 0,
    glare: w * h ? blown / (w * h) : 0,
    shortSide: Math.min(x1 - x0, y1 - y0),
  };
}

export function qualityProblems(quality: ImageQuality): QualityProblem[] {
  const problems: QualityProblem[] = [];
  if (quality.shortSide < LIMITS.minShortSide) problems.push('low_resolution');
  if (quality.sharpness < LIMITS.minSharpness) problems.push('blurry');
  if (quality.brightness < LIMITS.minBrightness) problems.push('too_dark');
  if (quality.brightness > LIMITS.maxBrightness) problems.push('too_bright');
  if (quality.glare > LIMITS.maxGlare) problems.push('glare');
  return problems;
}
