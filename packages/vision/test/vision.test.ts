import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  FACE_MATCH_THRESHOLD,
  ImageRejected,
  decodeRgb,
  detectFaces,
  faceEmbedding,
  faceSimilarity,
  headYaw,
  measureQuality,
  normaliseUpload,
  qualityProblems,
  sniffImageType,
  type RgbImage,
} from '../src/index.ts';

const fixture = (name: string) => readFileSync(new URL(`./fixtures/${name}.jpg`, import.meta.url));

async function face(name: string) {
  const image = await decodeRgb(fixture(name));
  const faces = await detectFaces(image);
  expect(faces).toHaveLength(1);
  return { image, face: faces[0]! };
}

async function embedding(name: string) {
  const { image, face: found } = await face(name);
  return faceEmbedding(image, found);
}

// These run the real models. They fail, never skip, when the models are missing: run
// `pnpm --filter @openkyc/vision models:fetch` first (CI does).
describe('face models', () => {
  it('finds one face with five landmarks in a portrait', async () => {
    const { face: found } = await face('person-a-portrait');
    expect(found.score).toBeGreaterThan(0.8);
    expect(found.landmarks).toHaveLength(5);
  });

  it('matches the same invented person and separates a different one', async () => {
    const portrait = await embedding('person-a-portrait');
    const selfie = await embedding('person-a-selfie-front');
    const stranger = await embedding('person-b-portrait');
    expect(faceSimilarity(portrait, selfie)).toBeGreaterThan(FACE_MATCH_THRESHOLD);
    expect(faceSimilarity(portrait, stranger)).toBeLessThan(FACE_MATCH_THRESHOLD);
  });

  it('measures head turns in the direction the head moved', async () => {
    const front = headYaw((await face('person-a-selfie-front')).face);
    const left = headYaw((await face('person-a-facing-image-left')).face);
    const right = headYaw((await face('person-a-facing-image-right')).face);
    expect(Math.abs(front)).toBeLessThan(0.15);
    expect(left).toBeLessThan(front - 0.15);
    expect(right).toBeGreaterThan(front + 0.15);
  });
});

describe('uploads', () => {
  it('recognises images by their bytes, not their name', () => {
    expect(sniffImageType(fixture('person-a-portrait'))).toBe('jpeg');
    expect(sniffImageType(new TextEncoder().encode('%PDF-1.7 not an image at all'))).toBeNull();
  });

  it('refuses a file that only claims to be an image', async () => {
    await expect(
      normaliseUpload(new TextEncoder().encode('<svg onload=alert(1)>....')),
    ).rejects.toBeInstanceOf(ImageRejected);
  });

  it('re-encodes an upload, dropping anything appended after the image', async () => {
    const original = fixture('person-a-portrait');
    const smuggled = Buffer.concat([original, Buffer.from('SECRET-PAYLOAD-AFTER-EOI')]);
    const { jpeg, width } = await normaliseUpload(smuggled);
    expect(width).toBe(538);
    expect(jpeg.includes(Buffer.from('SECRET-PAYLOAD'))).toBe(false);
  });
});

const flat = (value: number, side = 600): RgbImage => ({
  data: new Uint8Array(side * side * 3).fill(value),
  width: side,
  height: side,
});

describe('image quality', () => {
  it('flags a featureless, dark frame', () => {
    const problems = qualityProblems(measureQuality(flat(10)));
    expect(problems).toContain('too_dark');
    expect(problems).toContain('blurry');
  });

  it('flags a frame washed out by glare', () => {
    expect(qualityProblems(measureQuality(flat(255)))).toContain('glare');
  });

  it('passes a sharp, well lit photo', async () => {
    const image = await decodeRgb(fixture('person-a-portrait'));
    const problems = qualityProblems(measureQuality(image));
    expect(problems.filter((p) => p !== 'low_resolution')).toEqual([]);
  });
});
