import geometry from '../../../../brand/geometry.json';

interface LogoProps {
  className?: string;
  markOnly?: boolean;
  dark?: boolean;
}

export function Logo({ className = 'h-6 w-auto', markOnly = false, dark = false }: LogoProps) {
  const ringColor = dark ? '#FFFFFF' : '#0B1517';
  const checkColor = dark ? '#4FD8C1' : '#0E7A6D';
  const vb = markOnly ? geometry.viewBox.mark : geometry.viewBox.lockup;

  return (
    <svg
      viewBox={vb}
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={className}
      aria-label="OpenKYC"
    >
      <path d={geometry.ring} stroke={ringColor} strokeWidth={geometry.strokeWidth} strokeLinecap="round" />
      <path
        d={geometry.check}
        stroke={checkColor}
        strokeWidth={geometry.strokeWidth}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      {!markOnly && (
        <path
          d={geometry.wordmark.d}
          fill={ringColor}
          transform={`translate(${geometry.wordmark.x}, ${geometry.wordmark.baseline})`}
        />
      )}
    </svg>
  );
}
