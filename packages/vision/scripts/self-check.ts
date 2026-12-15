// Confirms this installation can read documents and compare faces: every model file is present
// and matches its pinned hash, and the face models, the MRZ reader and the barcode reader all
// load from local files. Needs no network; the image build runs it with networking turned off.
// Usage: pnpm --filter @openkyc/vision self-check   (in the image: bun packages/vision/scripts/self-check.ts)
// It fails when ONNX Runtime's telemetry is not switched off (ORT_DISABLE_TELEMETRY=1).
import sharp from 'sharp';
import {
  decodeRgb,
  detectFaces,
  MODEL_REGISTRY,
  normaliseUpload,
  readIdBarcodes,
  readMrz,
  stopMrzReader,
  verifiedModel,
  warmUpFaceModels,
  type ModelName,
} from '../src/index.ts';

const blank = await sharp({
  create: { width: 640, height: 480, channels: 3, background: { r: 240, g: 240, b: 236 } },
})
  .jpeg()
  .toBuffer();

const steps: Array<[string, () => Promise<unknown>]> = [
  [
    'model files',
    () => Promise.all(Object.keys(MODEL_REGISTRY).map((name) => verifiedModel(name as ModelName))),
  ],
  [
    'face models',
    async () => {
      await warmUpFaceModels();
      return detectFaces(await decodeRgb(blank));
    },
  ],
  ['MRZ reader', async () => readMrz((await normaliseUpload(blank)).jpeg)],
  ['barcode reader', async () => readIdBarcodes((await normaliseUpload(blank)).jpeg)],
];

let failed = false;
for (const [name, run] of steps) {
  try {
    await run();
    console.info(`ok      ${name}`);
  } catch (error) {
    failed = true;
    console.error(`FAILED  ${name}: ${error instanceof Error ? error.message : String(error)}`);
  }
}
await stopMrzReader();
if (failed) {
  console.error('Fix what failed, then run this again. Missing models: `pnpm models:fetch`.');
  process.exit(1);
}
console.info('Vision self-check passed.');
