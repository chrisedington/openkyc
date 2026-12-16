import sharp from 'sharp';
import { describe, expect, it } from 'vitest';
import { straightenedCrop } from '../src/mrz-crop.ts';

const page = async (width: number, height: number) => ({
  data: await sharp({ create: { width, height, channels: 3, background: '#888' } })
    .jpeg()
    .toBuffer(),
  width,
  height,
});

describe('cutting out the zone to read', () => {
  it('cuts the zone first, then turns it, so a zone running down the page comes out lying across', async () => {
    const crop = await straightenedCrop(
      await page(996, 1280),
      { left: 171, top: 0, width: 108, height: 1280 },
      -90,
    );
    const { width, height } = await sharp(crop!).metadata();
    expect(width).toBe(1800);
    expect(height).toBeLessThan(200);
  });

  it('keeps the part of a zone that runs past the edge of the page', async () => {
    const crop = await straightenedCrop(
      await page(1000, 800),
      { left: -40, top: 700, width: 1080, height: 160 },
      0,
    );
    const { width, height } = await sharp(crop!).metadata();
    expect(width).toBe(1800);
    expect(height).toBe(Math.round((100 / 1000) * 1800));
  });

  it('finds nothing to read in a zone off the page', async () => {
    expect(
      await straightenedCrop(await page(1000, 800), { left: 1200, top: 100, width: 300, height: 80 }, 0),
    ).toBeNull();
  });
});
