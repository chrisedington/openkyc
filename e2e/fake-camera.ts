import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';

/** Where the generated camera video goes; Chromium reads it as its webcam. Git ignores `.cache/`. */
export const FAKE_CAMERA_PATH = fileURLToPath(new URL('./.cache/fake-camera.y4m', import.meta.url));
const FIXTURES = new URL('../packages/vision/test/fixtures/', import.meta.url);

const WIDTH = 480;
const HEIGHT = 360;
const FPS = 8;

/** RGB to the I420 layout Y4M expects (BT.601, chroma averaged over 2×2 blocks). */
function toI420(rgb: Buffer): Buffer {
  const out = Buffer.alloc((WIDTH * HEIGHT * 3) / 2);
  const uOffset = WIDTH * HEIGHT;
  const vOffset = uOffset + (WIDTH * HEIGHT) / 4;
  for (let y = 0; y < HEIGHT; y++) {
    for (let x = 0; x < WIDTH; x++) {
      const i = (y * WIDTH + x) * 3;
      out[y * WIDTH + x] = Math.round(0.257 * rgb[i]! + 0.504 * rgb[i + 1]! + 0.098 * rgb[i + 2]! + 16);
    }
  }
  for (let y = 0; y < HEIGHT; y += 2) {
    for (let x = 0; x < WIDTH; x += 2) {
      let r = 0;
      let g = 0;
      let b = 0;
      for (const [dx, dy] of [
        [0, 0],
        [1, 0],
        [0, 1],
        [1, 1],
      ] as const) {
        const i = ((y + dy) * WIDTH + x + dx) * 3;
        r += rgb[i]!;
        g += rgb[i + 1]!;
        b += rgb[i + 2]!;
      }
      r /= 4;
      g /= 4;
      b /= 4;
      const c = (y / 2) * (WIDTH / 2) + x / 2;
      out[uOffset + c] = Math.round(-0.148 * r - 0.291 * g + 0.439 * b + 128);
      out[vOffset + c] = Math.round(0.439 * r - 0.368 * g - 0.071 * b + 128);
    }
  }
  return out;
}

async function frame(name: string): Promise<Buffer> {
  const rgb = await sharp(fileURLToPath(new URL(`${name}.jpg`, FIXTURES)))
    .resize(WIDTH, HEIGHT, { fit: 'contain', background: '#6b7476' })
    .removeAlpha()
    .raw()
    .toBuffer();
  return toI420(rgb);
}

/**
 * A looping webcam video of one invented person: looking straight, turning to their left, back
 * to straight, then to their right. Whichever order the challenge asks for, the loop contains it.
 */
export async function writeFakeCamera(): Promise<void> {
  const [straight, theirLeft, theirRight] = await Promise.all([
    frame('person-a-selfie-front'),
    frame('person-a-facing-image-right'),
    frame('person-a-facing-image-left'),
  ]);
  const hold = Math.round(FPS * 1.5);
  const sequence = [straight, theirLeft, straight, theirRight].flatMap((f) =>
    Array.from({ length: hold }, () => f),
  );
  const header = Buffer.from(`YUV4MPEG2 W${WIDTH} H${HEIGHT} F${FPS}:1 Ip A1:1 C420jpeg\n`);
  const marker = Buffer.from('FRAME\n');
  mkdirSync(dirname(FAKE_CAMERA_PATH), { recursive: true });
  writeFileSync(FAKE_CAMERA_PATH, Buffer.concat([header, ...sequence.flatMap((f) => [marker, f])]));
}
