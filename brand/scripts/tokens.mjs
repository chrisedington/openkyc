// Brand-level constants for generated assets. The site's CSS tokens live in
// apps/www/src/styles/tokens.css; keep the shared hex values identical.
export const COLORS = {
  ink: '#0B1517', // ink-950: text, primary buttons, the ring of the mark
  brand: '#0E7A6D', // verdigris-600: the check, links, focus
  bright: '#4FD8C1', // verdigris-300: the check on dark backgrounds
  muted: '#8A9A9D', // ink-400: grey lead-in on dark
  subtle: '#B9C5C7', // ink-300: secondary text on dark
  white: '#FFFFFF',
};

// The mark: an open ring (the O of "Open") and a check that leaves through the gap.
// Units are a 64 x 64 grid. Angles are degrees, counter-clockwise from 3 o'clock.
export const MARK = {
  cx: 31,
  cy: 33,
  r: 20,
  sw: 6,
  gapFrom: 8,
  gapTo: 72,
  start: [-9.5, 0.5],
  knee: [-2.5, 7.5],
  ext: 12,
};
