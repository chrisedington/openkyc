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
 * One invented person looking straight, turning to their left, back to straight, then to their
 * right, each held for 1.5 seconds. Whichever order the challenge asks for, the loop contains it.
 */
const POSES = [
  'person-a-selfie-front',
  'person-a-facing-image-right',
  'person-a-selfie-front',
  'person-a-facing-image-left',
] as const;
const HOLD_SECONDS = 1.5;

/** The loop as a webcam video Chromium plays through `--use-file-for-fake-video-capture`. */
export async function writeFakeCamera(): Promise<void> {
  const poses = await Promise.all(POSES.map(frame));
  const hold = Math.round(FPS * HOLD_SECONDS);
  const sequence = poses.flatMap((f) => Array.from({ length: hold }, () => f));
  const header = Buffer.from(`YUV4MPEG2 W${WIDTH} H${HEIGHT} F${FPS}:1 Ip A1:1 C420jpeg\n`);
  const marker = Buffer.from('FRAME\n');
  mkdirSync(dirname(FAKE_CAMERA_PATH), { recursive: true });
  writeFileSync(FAKE_CAMERA_PATH, Buffer.concat([header, ...sequence.flatMap((f) => [marker, f])]));
}

/** The same loop for a camera drawn on a canvas: each pose as a JPEG data URL, in order. */
export interface CanvasCameraLoop {
  poses: string[];
  holdMs: number;
  fps: number;
  width: number;
  height: number;
}

let canvasLoop: Promise<CanvasCameraLoop> | undefined;

export function canvasCameraLoop(): Promise<CanvasCameraLoop> {
  canvasLoop ??= Promise.all(
    POSES.map(async (name) => {
      const jpeg = await sharp(fileURLToPath(new URL(`${name}.jpg`, FIXTURES)))
        .resize(WIDTH, HEIGHT, { fit: 'contain', background: '#6b7476' })
        .jpeg({ quality: 90 })
        .toBuffer();
      return `data:image/jpeg;base64,${jpeg.toString('base64')}`;
    }),
  ).then((poses) => ({ poses, holdMs: HOLD_SECONDS * 1000, fps: FPS, width: WIDTH, height: HEIGHT }));
  return canvasLoop;
}
