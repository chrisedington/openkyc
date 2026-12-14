import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { prepareZXingModule, readBarcodes } from 'zxing-wasm/reader';
import type { NormalisedImage } from './image.ts';

export interface BarcodeRead {
  format: 'PDF417' | 'Code39';
  /** Decoded text. Untrusted: it came from a picture the applicant supplied. */
  text: string;
}

let ready: Promise<void> | null = null;

/** Loads the decoder from the installed package. Without this, zxing-wasm fetches it from a CDN. */
function prepare(): Promise<void> {
  ready ??= (async () => {
    const path = createRequire(import.meta.url).resolve('zxing-wasm/reader/zxing_reader.wasm');
    const bytes = await readFile(path);
    const wasmBinary = bytes.buffer.slice(
      bytes.byteOffset,
      bytes.byteOffset + bytes.byteLength,
    ) as ArrayBuffer;
    await prepareZXingModule({ overrides: { wasmBinary }, fireImmediately: true });
  })();
  return ready;
}

/** Reads the PDF417 and Code 39 barcodes found on the back of identity cards. */
export async function readIdBarcodes(image: NormalisedImage): Promise<BarcodeRead[]> {
  await prepare();
  const results = await readBarcodes(image, {
    formats: ['PDF417', 'Code39'],
    tryHarder: true,
    tryRotate: true,
    maxNumberOfSymbols: 4,
  });
  return results
    .filter((r) => r.isValid && (r.format === 'PDF417' || r.format === 'Code39'))
    .map((r) => ({ format: r.format as BarcodeRead['format'], text: r.text }));
}
