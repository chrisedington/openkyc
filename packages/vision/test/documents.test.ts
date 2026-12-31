import { readFileSync } from 'node:fs';
import { afterAll, describe, expect, it } from 'vitest';
import sharp from 'sharp';
import { ICAO_SPECIMEN_MRZ_TD3, parseZaIdNumber, validateMrz } from '@openkyc/core';
import {
  decodeRgb,
  detectFaces,
  faceEmbedding,
  faceSimilarity,
  FACE_MATCH_THRESHOLD,
  normaliseUpload,
  readIdBarcodes,
  readMrz,
  stopMrzReader,
} from '../src/index.ts';

const fixture = (name: string) => readFileSync(new URL(`./fixtures/${name}.jpg`, import.meta.url));
const upload = async (name: string) => (await normaliseUpload(fixture(name))).jpeg;

afterAll(async () => {
  await stopMrzReader();
});

// Real OCR and barcode decoding on generated specimen documents. They fail, never skip, when the
// OCR model is missing: run `pnpm models:fetch` first.
describe('reading documents', () => {
  it('finishes a queued passport read before stopping the shared OCR thread', async () => {
    const finished: string[] = [];
    const read = readMrz(await upload('specimen-passport-photo')).then(() => finished.push('read'));
    const stop = stopMrzReader().then(() => finished.push('stop'));
    await Promise.all([read, stop]);
    expect(finished).toEqual(['read', 'stop']);
  }, 30_000);

  it('reads and corrects the MRZ from a tilted, blurred photo of a specimen passport', async () => {
    const read = await readMrz(await upload('specimen-passport-photo'));
    expect(read?.format).toBe('TD3');
    expect(read?.lines).toEqual([...ICAO_SPECIMEN_MRZ_TD3]);
    const mrz = validateMrz(read!.lines, new Date('2026-12-14T00:00:00Z'));
    expect(mrz.checkDigitsValid).toBe(true);
    expect(mrz.lastName).toBe('ERIKSSON');
  }, 30_000);

  it('reads the MRZ of a specimen passport lying sideways in an upright photo', async () => {
    const sideways = await sharp(fixture('specimen-passport-photo')).rotate(90).toBuffer();
    const read = await readMrz((await normaliseUpload(sideways)).jpeg);
    expect(read?.lines).toEqual([...ICAO_SPECIMEN_MRZ_TD3]);
  }, 60_000);

  it('reads the MRZ of a specimen passport photographed upside down', async () => {
    const upsideDown = await sharp(fixture('specimen-passport-photo')).rotate(180).toBuffer();
    const read = await readMrz((await normaliseUpload(upsideDown)).jpeg);
    expect(read?.lines).toEqual([...ICAO_SPECIMEN_MRZ_TD3]);
  }, 60_000);

  it('finds no MRZ on a photo of a face', async () => {
    expect(await readMrz(await upload('person-a-selfie-front'))).toBeNull();
  }, 30_000);

  it('reads both barcodes on the back of a specimen ID card', async () => {
    const reads = await readIdBarcodes(await upload('specimen-id-card-back'));
    const code39 = reads.find((r) => r.format === 'Code39');
    const pdf417 = reads.find((r) => r.format === 'PDF417');
    expect(code39?.text).toBe('8001015009087');
    expect(parseZaIdNumber(code39!.text).valid).toBe(true);
    expect(pdf417?.text).toContain('8001015009087');
  });

  it('matches the portrait printed on the passport to a selfie of the same person', async () => {
    const page = await decodeRgb(fixture('specimen-passport-photo'));
    const [portrait] = await detectFaces(page);
    const selfie = await decodeRgb(fixture('person-a-selfie-front'));
    const [face] = await detectFaces(selfie);
    const similarity = faceSimilarity(
      await faceEmbedding(page, portrait!),
      await faceEmbedding(selfie, face!),
    );
    expect(similarity).toBeGreaterThan(FACE_MATCH_THRESHOLD);
  });
});
