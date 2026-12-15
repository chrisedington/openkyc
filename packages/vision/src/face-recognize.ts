import type { Face, Point } from './face-detect.ts';
import { sampleChannel, type RgbImage } from './image.ts';
import { floatTensor, session } from './onnx.ts';

const SIZE = 112;
/** Where SFace expects the five landmarks in its 112×112 input. */
const REFERENCE: Point[] = [
  [38.2946, 51.6963],
  [73.5318, 51.5014],
  [56.0252, 71.7366],
  [41.5493, 92.3655],
  [70.7299, 92.2041],
];

/** Cosine similarity at or above which two faces count as the same person: the threshold OpenCV publishes for SFace. */
export const FACE_MATCH_THRESHOLD = 0.363;

/** Least-squares similarity transform (rotation, uniform scale, translation) from src to dst. */
function similarityTransform(src: readonly Point[], dst: readonly Point[]) {
  const n = src.length;
  const mean = (pts: readonly Point[], k: 0 | 1) => pts.reduce((sum, p) => sum + p[k], 0) / n;
  const [sx, sy, dx, dy] = [mean(src, 0), mean(src, 1), mean(dst, 0), mean(dst, 1)];
  let a = 0;
  let b = 0;
  let norm = 0;
  for (let i = 0; i < n; i++) {
    const px = src[i]![0] - sx;
    const py = src[i]![1] - sy;
    const qx = dst[i]![0] - dx;
    const qy = dst[i]![1] - dy;
    a += px * qx + py * qy;
    b += px * qy - py * qx;
    norm += px * px + py * py;
  }
  a /= norm;
  b /= norm;
  return { a, b, tx: dx - (a * sx - b * sy), ty: dy - (b * sx + a * sy) };
}

/** Warps the face so its landmarks land on SFace's reference points. */
export function alignFace(image: RgbImage, face: Face): RgbImage {
  const t = similarityTransform(face.landmarks, REFERENCE);
  const det = t.a * t.a + t.b * t.b;
  const out = new Uint8Array(SIZE * SIZE * 3);
  for (let y = 0; y < SIZE; y++) {
    for (let x = 0; x < SIZE; x++) {
      const ux = x - t.tx;
      const uy = y - t.ty;
      const sx = (t.a * ux + t.b * uy) / det;
      const sy = (-t.b * ux + t.a * uy) / det;
      for (let ch = 0; ch < 3; ch++) {
        out[(y * SIZE + x) * 3 + ch] = Math.round(sampleChannel(image, sx, sy, ch));
      }
    }
  }
  return { data: out, width: SIZE, height: SIZE };
}

/** A unit-length 128-number description of a face. Kept in memory only, never stored. */
export async function faceEmbedding(image: RgbImage, face: Face): Promise<Float32Array> {
  const model = await session('sface');
  const aligned = alignFace(image, face);
  const plane = SIZE * SIZE;
  const input = new Float32Array(3 * plane);
  for (let i = 0; i < plane; i++) {
    input[i] = aligned.data[i * 3]!;
    input[plane + i] = aligned.data[i * 3 + 1]!;
    input[2 * plane + i] = aligned.data[i * 3 + 2]!;
  }
  const out = await model.run({ data: await floatTensor(input, [1, 3, SIZE, SIZE]) });
  const vector = out['fc1']!.data as Float32Array;
  const length = Math.hypot(...vector);
  return vector.map((v) => v / length);
}

export function faceSimilarity(a: Float32Array, b: Float32Array): number {
  let sum = 0;
  for (let i = 0; i < a.length; i++) sum += a[i]! * b[i]!;
  return sum;
}
