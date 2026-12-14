// Guilloche: the fine interlaced line-work printed on passports, ID cards and banknotes.
// OpenKYC uses it as its texture because it is the visual language of a document
// that was made to be checked. Every curve here is generated, not traced.
const r1 = (n) => Math.round(n);

function polyline(points) {
  let d = `M${r1(points[0][0])} ${r1(points[0][1])}`;
  for (let i = 1; i < points.length; i++) d += `L${r1(points[i][0])} ${r1(points[i][1])}`;
  return `${d}Z`;
}

// A rosette: closed polar curves whose radius is modulated by two harmonics.
// Two families drift in opposite phase, so their lines cross like engraved line-work.
export function rosettePath({ cx, cy, scale = 1, lines = 18, steps = 360 }) {
  const ring = (base, step, amp, k, harmonic, drift) => {
    const out = [];
    for (let i = 0; i < lines; i++) {
      const phase = drift * (i / lines) * ((2 * Math.PI) / k);
      const r0 = (base + i * step) * scale;
      const pts = [];
      for (let s = 0; s <= steps; s++) {
        const t = (s / steps) * Math.PI * 2;
        const r =
          r0 + amp * scale * Math.cos(k * t + phase) + harmonic * scale * Math.cos(3 * k * t - phase * 3);
        pts.push([cx + r * Math.cos(t), cy + r * Math.sin(t)]);
      }
      out.push(polyline(pts));
    }
    return out.join('');
  };
  return (
    ring(340, 3, 30, 12, 10, 1) +
    ring(340, 3, 30, 12, 10, -1) +
    ring(196, 2.4, 20, 18, 0, 1) +
    ring(196, 2.4, 20, 18, 0, -1)
  );
}

// Horizontal bands of interfering sine waves, like the border of a banknote.
export function wavePath({ width, height, lines = 22, steps = 260 }) {
  const paths = [];
  for (let i = 0; i < lines; i++) {
    const phase = (i / lines) * Math.PI;
    const mid = height / 2 + (i - lines / 2) * 2.4;
    let d = '';
    for (let s = 0; s <= steps; s++) {
      const x = (s / steps) * width;
      const y =
        mid +
        height * 0.26 * Math.sin((x / width) * Math.PI * 6 + phase) +
        height * 0.08 * Math.sin((x / width) * Math.PI * 22 - phase * 2);
      d += `${s === 0 ? 'M' : 'L'}${r1(x)} ${r1(y)}`;
    }
    paths.push(d);
  }
  return paths.join('');
}
