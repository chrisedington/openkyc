import sharp from 'sharp';
import { describe, expect, it } from 'vitest';
import { normalizeLogo } from '../src/logo.ts';

/** Deterministic noise: the hardest picture to compress, standing in for a photograph. */
function noise(width: number, height: number): Buffer {
  const pixels = Buffer.alloc(width * height * 4);
  let seed = 7;
  for (let i = 0; i < pixels.length; i++) {
    seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648;
    pixels[i] = seed >> 23;
  }
  return pixels;
}

describe('workspace logos', () => {
  it('redraws a large transparent image as a palette PNG of at most 256 pixels, keeping alpha', async () => {
    const input = await sharp(noise(1200, 600), { raw: { width: 1200, height: 600, channels: 4 } })
      .png()
      .toBuffer();
    const logo = await normalizeLogo(input);
    expect(logo).toMatchObject({ width: 256, height: 128 });
    const meta = await sharp(logo?.png).metadata();
    expect(meta).toMatchObject({ format: 'png', hasAlpha: true, isPalette: true });
    // Noise is the worst case: the palette keeps it near one byte a pixel.
    expect(logo?.png.length).toBeLessThan(70_000);
  });

  it('never enlarges a small logo', async () => {
    const small = await sharp({ create: { width: 40, height: 20, channels: 3, background: '#1D4ED8' } })
      .jpeg()
      .toBuffer();
    expect(await normalizeLogo(small)).toMatchObject({ width: 40, height: 20 });
  });

  it('refuses SVG, GIF and anything that is not an image', async () => {
    const svg = Buffer.from(
      '<svg xmlns="http://www.w3.org/2000/svg" width="8" height="8"><script>alert(1)</script></svg>',
    );
    const gif = await sharp({ create: { width: 8, height: 8, channels: 3, background: '#000' } })
      .gif()
      .toBuffer();
    for (const input of [svg, gif, Buffer.from('not an image'), Buffer.alloc(0)]) {
      expect(await normalizeLogo(input)).toBeNull();
    }
  });
});
