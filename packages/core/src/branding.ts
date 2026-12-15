/** The colour a workspace shows applicants until it picks its own. */
export const DEFAULT_BRAND_COLOR = '#0E7A6D';

/**
 * The brand colour fills progress bars and badges on white, so it needs the 3:1 contrast WCAG asks
 * of graphics. Text on it picks white or ink, whichever reads better.
 */
export const MIN_BRAND_CONTRAST = 3;

const INK = '#0B1215';
const WHITE = '#FFFFFF';

/** `#abc`, `abc` or `#aabbcc` as `#AABBCC`; anything else is not a colour. */
export function normalizeHexColor(raw: string): string | null {
  const match = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(raw.trim());
  const digits = match?.[1];
  if (!digits) return null;
  const full = digits.length === 3 ? [...digits].map((d) => d + d).join('') : digits;
  return `#${full.toUpperCase()}`;
}

function luminance(hex: string): number {
  const channel = (at: number) => {
    const value = Number.parseInt(hex.slice(at, at + 2), 16) / 255;
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * channel(1) + 0.7152 * channel(3) + 0.0722 * channel(5);
}

/** WCAG contrast between two `#RRGGBB` colours, from 1 to 21. */
export function contrastRatio(a: string, b: string): number {
  const [x, y] = [luminance(a), luminance(b)];
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}

/** Whether the colour stands out enough on the white applicant page. */
export const brandColorContrast = (hex: string): number => contrastRatio(hex, WHITE);

/** White or ink, whichever is easier to read on the colour. */
export function textColorOn(hex: string): string {
  return contrastRatio(hex, WHITE) >= contrastRatio(hex, INK) ? WHITE : INK;
}
