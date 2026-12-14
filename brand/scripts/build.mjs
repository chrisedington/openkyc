#!/usr/bin/env node
// Builds every OpenKYC brand asset from one set of geometry and colour tokens.
//
//   pnpm brand --fonts /path/to/fonts
//
// The fonts directory must hold InterDisplay-SemiBold.ttf, InterDisplay-Medium.ttf
// (rsms/inter v4.1, "extras/ttf") and JetBrainsMono-Medium.ttf (JetBrains Mono v2.304).
// Both are SIL Open Font License. Outputs are committed, so you only run this when
// the mark, the wordmark or a colour changes. See brand/README.md.
import { mkdirSync, writeFileSync, copyFileSync, readdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import opentype from 'opentype.js';
import sharp from 'sharp';
import { COLORS, MARK } from './tokens.mjs';
import { rosettePath, wavePath } from './guilloche.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const fontsArg = process.argv.indexOf('--fonts');
if (fontsArg === -1) {
  console.error('Pass --fonts <dir>. See brand/README.md for the files it needs.');
  process.exit(1);
}
const fontsDir = resolve(process.argv[fontsArg + 1]);
const font = (name) => opentype.loadSync(join(fontsDir, name));
const display = font('InterDisplay-SemiBold.ttf');
const medium = font('InterDisplay-Medium.ttf');
const mono = font('JetBrainsMono-Medium.ttf');

const out = {
  logo: join(root, 'brand/logo'),
  social: join(root, 'brand/social'),
  pub: join(root, 'apps/www/public'),
  pubBrand: join(root, 'apps/www/public/brand'),
  textures: join(root, 'apps/www/public/textures'),
};
Object.values(out).forEach((d) => mkdirSync(d, { recursive: true }));

// ---------- Mark ----------
const rad = (d) => (d * Math.PI) / 180;
const n2 = (n) => +n.toFixed(2);
function markGeometry({ r, sw, gapFrom, gapTo, cx, cy, start, knee, ext }) {
  const P = (t) => [cx + r * Math.cos(rad(t)), cy - r * Math.sin(rad(t))];
  const a = P(gapTo);
  const b = P(gapFrom);
  const ring = `M${n2(a[0])} ${n2(a[1])}A${r} ${r} 0 1 0 ${n2(b[0])} ${n2(b[1])}`;
  const g = P((gapFrom + gapTo) / 2);
  const k = [cx + knee[0], cy + knee[1]];
  const s = [cx + start[0], cy + start[1]];
  const dx = g[0] - k[0];
  const dy = g[1] - k[1];
  const len = Math.hypot(dx, dy);
  const tip = [g[0] + (dx / len) * ext, g[1] + (dy / len) * ext];
  const check = `M${n2(s[0])} ${n2(s[1])}L${n2(k[0])} ${n2(k[1])}L${n2(tip[0])} ${n2(tip[1])}`;
  return { ring, check, sw };
}
const mark = markGeometry(MARK);

// ---------- Text to outlines ----------
function outline(f, text, size, { tracking = 0 } = {}) {
  const glyphs = f.stringToGlyphs(text);
  const scale = size / f.unitsPerEm;
  let x = 0;
  let d = '';
  glyphs.forEach((g, i) => {
    d += g.getPath(x, 0, size).toPathData(2);
    const next = glyphs[i + 1];
    if (next) x += (g.advanceWidth + f.getKerningValue(g, next)) * scale + tracking * size;
    else x += g.advanceWidth * scale;
  });
  return { d, width: x, capHeight: f.tables.os2.sCapHeight * scale };
}

const word = outline(display, 'OpenKYC', 40, { tracking: -0.012 });
const wordX = 70;
const wordBaseline = n2(MARK.cy + word.capHeight / 2);
const lockupWidth = Math.ceil(wordX + word.width + 2);

const markPaths = (ring, accent) =>
  `<path d="${mark.ring}" stroke="${ring}" stroke-width="${mark.sw}" stroke-linecap="round"/>` +
  `<path d="${mark.check}" stroke="${accent}" stroke-width="${mark.sw}" stroke-linecap="round" stroke-linejoin="round"/>`;

const lockupSvg = (text, ring, accent) =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="${lockupWidth * 4}" height="256" viewBox="0 0 ${lockupWidth} 64" fill="none" role="img" aria-label="OpenKYC">` +
  markPaths(ring, accent) +
  `<path transform="translate(${wordX} ${wordBaseline})" fill="${text}" d="${word.d}"/></svg>\n`;

const markSvg = (ring, accent, tile) =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64" viewBox="0 0 64 64" fill="none" role="img" aria-label="OpenKYC">` +
  (tile ? `<rect width="64" height="64" rx="15" fill="${tile}"/>` : '') +
  markPaths(ring, accent) +
  `</svg>\n`;

const { ink, brand, bright, white } = COLORS;
const logos = {
  'logo-light.svg': lockupSvg(ink, ink, brand),
  'logo-dark.svg': lockupSvg(white, white, bright),
  'logo-mono-ink.svg': lockupSvg(ink, ink, ink),
  'logo-mono-white.svg': lockupSvg(white, white, white),
  'mark.svg': markSvg(ink, brand),
  'mark-dark.svg': markSvg(white, bright),
  'mark-mono.svg': markSvg(ink, ink),
  'app-icon.svg': markSvg(white, bright, ink),
};
for (const [name, svg] of Object.entries(logos)) {
  writeFileSync(join(out.logo, name), svg);
  writeFileSync(join(out.pubBrand, name), svg);
}

// The site's <Logo> reads this file, so the web header and the SVG files never drift.
writeFileSync(
  join(root, 'brand/geometry.json'),
  `${JSON.stringify(
    {
      viewBox: { mark: '0 0 64 64', lockup: `0 0 ${lockupWidth} 64` },
      ring: mark.ring,
      check: mark.check,
      strokeWidth: mark.sw,
      wordmark: { d: word.d, x: wordX, baseline: wordBaseline },
    },
    null,
    2,
  )}\n`,
);

// ---------- Textures (used as CSS masks, so CSS picks the colour) ----------
writeFileSync(join(out.textures, 'rosette.svg'), svgDoc(1200, 1200, rosettePath({ cx: 600, cy: 600 }), 0.7));
writeFileSync(
  join(out.textures, 'waves.svg'),
  svgDoc(1600, 400, wavePath({ width: 1600, height: 400 }), 0.7),
);
function svgDoc(w, h, d, sw) {
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}" fill="none"><path d="${d}" stroke="#000" stroke-width="${sw}"/></svg>\n`;
}

// ---------- Social images ----------
async function socialCard(width, height, file) {
  const pad = 80;
  const headA = outline(display, 'Know your customer.', 84, { tracking: -0.03 });
  const headB = outline(display, 'Show your work.', 84, { tracking: -0.03 });
  const sub = outline(medium, 'The open-source agentic KYC and KYB platform.', 32, { tracking: -0.01 });
  const foot = outline(mono, 'APACHE-2.0  ·  SELF-HOSTABLE  ·  PRE-ALPHA', 20, { tracking: 0.04 });
  const logoScale = 0.95;
  const rosette = rosettePath({ cx: width - 150, cy: height / 2 + 40, scale: 0.78 });
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">
  <defs><radialGradient id="glow" cx="0.85" cy="0.35" r="0.7"><stop offset="0" stop-color="${COLORS.brand}" stop-opacity="0.55"/><stop offset="1" stop-color="${ink}" stop-opacity="0"/></radialGradient></defs>
  <rect width="${width}" height="${height}" fill="${ink}"/>
  <rect width="${width}" height="${height}" fill="url(#glow)"/>
  <path d="${rosette}" stroke="${bright}" stroke-opacity="0.22" stroke-width="0.9" fill="none"/>
  <g transform="translate(${pad} ${pad - 6}) scale(${logoScale})" fill="none">${markPaths(white, bright)}<path transform="translate(${wordX} ${wordBaseline})" fill="${white}" d="${word.d}"/></g>
  <path transform="translate(${pad} ${height / 2 + 10})" fill="${COLORS.muted}" d="${headA.d}"/>
  <path transform="translate(${pad} ${height / 2 + 104})" fill="${white}" d="${headB.d}"/>
  <path transform="translate(${pad} ${height / 2 + 170})" fill="${COLORS.subtle}" d="${sub.d}"/>
  <path transform="translate(${pad} ${height - pad + 20})" fill="${bright}" d="${foot.d}"/>
</svg>`;
  await sharp(Buffer.from(svg)).png({ compressionLevel: 9 }).toFile(file);
}
await socialCard(1200, 630, join(out.social, 'og-image.png'));
await socialCard(1280, 640, join(out.social, 'github-social-preview.png'));
copyFileSync(join(out.social, 'og-image.png'), join(out.pub, 'og-image.png'));

// ---------- Favicons ----------
const appIcon = Buffer.from(logos['app-icon.svg']);
const png = (size) =>
  sharp(appIcon, { density: Math.max(72, size * 4) })
    .resize(size, size)
    .png()
    .toBuffer();
writeFileSync(join(out.pub, 'favicon.svg'), logos['app-icon.svg']);
writeFileSync(join(out.pub, 'apple-touch-icon.png'), await png(180));
writeFileSync(join(out.pub, 'icon-192.png'), await png(192));
writeFileSync(join(out.pub, 'icon-512.png'), await png(512));
writeFileSync(join(out.pub, 'favicon.ico'), ico([await png(16), await png(32), await png(48)], [16, 32, 48]));

// An ICO file can hold PNG images directly: a 6-byte header, a 16-byte entry per image, then the PNGs.
function ico(images, sizes) {
  const header = Buffer.alloc(6 + 16 * images.length);
  header.writeUInt16LE(0, 0);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(images.length, 4);
  let offset = header.length;
  images.forEach((img, i) => {
    const e = 6 + i * 16;
    header.writeUInt8(sizes[i] % 256, e);
    header.writeUInt8(sizes[i] % 256, e + 1);
    header.writeUInt8(0, e + 2);
    header.writeUInt8(0, e + 3);
    header.writeUInt16LE(1, e + 4);
    header.writeUInt16LE(32, e + 6);
    header.writeUInt32LE(img.length, e + 8);
    header.writeUInt32LE(offset, e + 12);
    offset += img.length;
  });
  return Buffer.concat([header, ...images]);
}

console.log('Brand assets written:');
for (const d of [out.logo, out.social, out.textures])
  console.log(' ', d.replace(`${root}/`, ''), readdirSync(d).join(', '));
