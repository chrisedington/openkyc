import { correctMrzOcr, type MrzCorrection } from '@openkyc/core';
import sharp from 'sharp';
import { createWorker, PSM, type Line, type Worker } from 'tesseract.js';
import type { NormalisedImage } from './image.ts';
import { mrzZoneLines } from './mrz-lines.ts';
import { MODEL_REGISTRY, modelsDir, verifiedModel } from './models-registry.ts';

const WHITELIST = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789<';
/** Tilts tried in turn: a phone photo of a page is rarely level. */
const ANGLES = [0, -5, 5, -10, 10];
/** Then the page turned a quarter each way, as a passport lying sideways in an upright photo is. */
const QUARTER_TURNS = [90, 270];

let workerPromise: Promise<Worker> | null = null;
let queue: Promise<unknown> = Promise.resolve();

async function startWorker(): Promise<Worker> {
  await verifiedModel('ocrb');
  const lang = MODEL_REGISTRY.ocrb.file.replace(/\.traineddata$/, '');
  // langPath points at the verified local file; without it tesseract.js downloads from a CDN.
  return createWorker(lang, 1, { langPath: modelsDir(), gzip: false, cacheMethod: 'none' });
}

function worker(): Promise<Worker> {
  if (!workerPromise) {
    workerPromise = startWorker();
    workerPromise.catch(() => (workerPromise = null));
  }
  return workerPromise;
}

/** One OCR job at a time per process: the worker is single-threaded and holds its state between calls. */
function serialised<T>(job: () => Promise<T>): Promise<T> {
  const run = queue.then(job, job);
  queue = run.catch(() => undefined);
  return run;
}

export interface MrzRead extends MrzCorrection {
  /** The lines as OCR returned them, before correction. */
  rawLines: string[];
}

/**
 * Reads the machine-readable zone from a photo of a passport or ID card. A first pass finds the
 * zone's lines; the second crops them with a margin, straightens them by their baseline, enlarges
 * them and reads them as one block. Returns null when no MRZ could be read.
 */
export function readMrz(image: NormalisedImage): Promise<MrzRead | null> {
  return serialised(async () => {
    const ocr = await worker();
    const base = sharp(image).rotate().greyscale().normalise();
    // Sharp applies one rotation per pipeline, so a quarter turn is made before the rest.
    const pages = [
      ...ANGLES.map(
        (angle) => () =>
          base.clone().rotate(angle, { background: '#888' }).toBuffer({ resolveWithObject: true }),
      ),
      ...QUARTER_TURNS.map(
        (turn) => async () =>
          sharp(await sharp(image).rotate(turn).toBuffer())
            .greyscale()
            .normalise()
            .toBuffer({ resolveWithObject: true }),
      ),
    ];
    for (const render of pages) {
      const page = await render();
      await ocr.setParameters({ tessedit_char_whitelist: WHITELIST, tessedit_pageseg_mode: PSM.AUTO });
      const first = await ocr.recognize(page.data, {}, { blocks: true });
      const lines: Line[] = (first.data.blocks ?? []).flatMap((b) => b.paragraphs.flatMap((p) => p.lines));
      const mrz = mrzZoneLines(lines);
      if (mrz.length < 2) continue;

      const x0 = Math.min(...mrz.map((l) => l.bbox.x0));
      const y0 = Math.min(...mrz.map((l) => l.bbox.y0));
      const x1 = Math.max(...mrz.map((l) => l.bbox.x1));
      const y1 = Math.max(...mrz.map((l) => l.bbox.y1));
      const left = Math.max(0, Math.round(x0 - (x1 - x0) * 0.04));
      const top = Math.max(0, Math.round(y0 - (y1 - y0) * 0.35));
      const width = Math.min(page.info.width - left, Math.round((x1 - x0) * 1.08));
      const height = Math.min(page.info.height - top, Math.round((y1 - y0) * 1.7));
      const slope =
        mrz.reduce(
          (s, l) => s + (l.baseline.y1 - l.baseline.y0) / Math.max(1, l.baseline.x1 - l.baseline.x0),
          0,
        ) / mrz.length;
      const crop = await sharp(page.data)
        .extract({ left, top, width, height })
        .rotate((-Math.atan(slope) * 180) / Math.PI, { background: '#fff' })
        .resize({ width: 1800 })
        .normalise()
        .sharpen()
        .toBuffer();

      await ocr.setParameters({
        tessedit_char_whitelist: WHITELIST,
        tessedit_pageseg_mode: PSM.SINGLE_BLOCK,
      });
      const second = await ocr.recognize(crop);
      const rawLines = second.data.text
        .split('\n')
        .map((l) => l.replace(/\s/g, ''))
        .filter((l) => l.length >= 28);
      const corrected = pickMrzLines(rawLines);
      if (corrected) return { ...corrected, rawLines };
    }
    return null;
  });
}

/**
 * Chooses the MRZ among the lines read: three lines of about 30 characters (TD1) or two of
 * about 36 (TD2) or 44 (TD3). Stray lines of other lengths are ignored rather than shifting
 * which lines are taken.
 */
function pickMrzLines(lines: string[]): ReturnType<typeof correctMrzOcr> {
  const near = (width: number) => lines.filter((l) => Math.abs(l.length - width) <= 2);
  for (const [width, count] of [
    [44, 2],
    [36, 2],
    [30, 3],
  ] as const) {
    const candidates = near(width);
    if (candidates.length >= count) {
      const fixed = correctMrzOcr(candidates.slice(-count));
      if (fixed) return fixed;
    }
  }
  return null;
}

export async function stopMrzReader(): Promise<void> {
  const pending = workerPromise;
  workerPromise = null;
  if (pending) await (await pending).terminate();
}
