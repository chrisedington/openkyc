import { resizeRgb, type RgbImage } from './image.ts';
import { floatTensor, session } from './onnx.ts';

export type Point = [number, number];

/** A detected face. Landmarks are right eye, left eye, nose tip, right and left mouth corners. */
export interface Face {
  box: { x: number; y: number; w: number; h: number };
  landmarks: [Point, Point, Point, Point, Point];
  score: number;
}

const INPUT = 640;
const unit = (v: number) => Math.min(1, Math.max(0, v));
const STRIDES = [8, 16, 32] as const;

function iou(a: Face['box'], b: Face['box']): number {
  const x1 = Math.max(a.x, b.x);
  const y1 = Math.max(a.y, b.y);
  const x2 = Math.min(a.x + a.w, b.x + b.w);
  const y2 = Math.min(a.y + a.h, b.y + b.h);
  const inter = Math.max(0, x2 - x1) * Math.max(0, y2 - y1);
  return inter / (a.w * a.h + b.w * b.h - inter);
}

function suppressOverlaps(faces: Face[], threshold: number): Face[] {
  const kept: Face[] = [];
  for (const face of faces.toSorted((a, b) => b.score - a.score)) {
    if (kept.every((k) => iou(k.box, face.box) < threshold)) kept.push(face);
  }
  return kept;
}

/**
 * Finds faces with YuNet. The image is scaled to fit 640×640 (padded, not stretched) and fed as
 * BGR 0–255; boxes and landmarks come back in the original image's pixels, largest score first.
 */
export async function detectFaces(image: RgbImage, minScore = 0.6): Promise<Face[]> {
  const model = await session('yunet');
  const scale = INPUT / Math.max(image.width, image.height);
  const w = Math.round(image.width * scale);
  const h = Math.round(image.height * scale);
  const resized = await resizeRgb(image, w, h);

  const plane = INPUT * INPUT;
  const input = new Float32Array(3 * plane);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const s = (y * w + x) * 3;
      const d = y * INPUT + x;
      input[d] = resized[s + 2]!;
      input[plane + d] = resized[s + 1]!;
      input[2 * plane + d] = resized[s]!;
    }
  }

  const out = await model.run({ input: await floatTensor(input, [1, 3, INPUT, INPUT]) });
  const faces: Face[] = [];
  for (const stride of STRIDES) {
    const cols = INPUT / stride;
    const cls = out[`cls_${stride}`]!.data as Float32Array;
    const obj = out[`obj_${stride}`]!.data as Float32Array;
    const bbox = out[`bbox_${stride}`]!.data as Float32Array;
    const kps = out[`kps_${stride}`]!.data as Float32Array;
    for (let i = 0; i < cls.length; i++) {
      const score = Math.sqrt(unit(cls[i]!) * unit(obj[i]!));
      if (score < minScore) continue;
      const r = Math.floor(i / cols);
      const c = i % cols;
      const cx = (c + bbox[i * 4]!) * stride;
      const cy = (r + bbox[i * 4 + 1]!) * stride;
      const bw = Math.exp(bbox[i * 4 + 2]!) * stride;
      const bh = Math.exp(bbox[i * 4 + 3]!) * stride;
      const point = (n: number): Point => [
        ((kps[i * 10 + 2 * n]! + c) * stride) / scale,
        ((kps[i * 10 + 2 * n + 1]! + r) * stride) / scale,
      ];
      faces.push({
        box: { x: (cx - bw / 2) / scale, y: (cy - bh / 2) / scale, w: bw / scale, h: bh / scale },
        landmarks: [point(0), point(1), point(2), point(3), point(4)],
        score,
      });
    }
  }
  return suppressOverlaps(faces, 0.3);
}

/**
 * Head turn from landmarks: how far the nose sits from the midpoint between the eyes, in eye
 * distances, measured on the frame as the camera captured it (not mirrored). Positive means the
 * nose is towards the image's right, which is the person's own left: they turned their head left.
 */
export function headYaw(face: Face): number {
  const [rightEye, leftEye, nose] = face.landmarks;
  const midX = (rightEye[0] + leftEye[0]) / 2;
  const eyeDistance = Math.hypot(leftEye[0] - rightEye[0], leftEye[1] - rightEye[1]);
  return eyeDistance === 0 ? 0 : (nose[0] - midX) / eyeDistance;
}

/** The face's share of the frame's shorter side; small faces are too far from the camera. */
export function faceSize(face: Face, image: RgbImage): number {
  return Math.max(face.box.w, face.box.h) / Math.min(image.width, image.height);
}
