import { useMemo } from 'react';
import { encode } from 'uqr';

/**
 * A QR code drawn in the page from the value itself. The value is the applicant's link, which is
 * their credential, so it is never sent to a service to be drawn.
 */
export function QrCode({ value, label, size = 176 }: { value: string; label: string; size?: number }) {
  const { path, modules } = useMemo(() => {
    const { data } = encode(value, { ecc: 'M', border: 0 });
    let d = '';
    for (const [y, row] of data.entries()) {
      for (const [x, dark] of row.entries()) if (dark) d += `M${x} ${y}h1v1h-1z`;
    }
    return { path: d, modules: data.length };
  }, [value]);
  const quiet = 2;
  return (
    <svg
      role="img"
      aria-label={label}
      data-testid="handoff-qr"
      viewBox={`${-quiet} ${-quiet} ${modules + quiet * 2} ${modules + quiet * 2}`}
      width={size}
      height={size}
      shapeRendering="crispEdges"
      className="text-ink-950"
    >
      <rect x={-quiet} y={-quiet} width={modules + quiet * 2} height={modules + quiet * 2} fill="#fff" />
      <path d={path} fill="currentColor" />
    </svg>
  );
}
