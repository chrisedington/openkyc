import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import registry from '../models.json' with { type: 'json' };

export type ModelName = keyof typeof registry;
export const ONNX_MODELS = ['yunet', 'sface'] as const satisfies readonly ModelName[];
export type OnnxModelName = (typeof ONNX_MODELS)[number];

export interface ModelEntry {
  file: string;
  url: string;
  sha256: string;
  bytes: number;
  license: string;
  source: string;
  runtime: string;
}

export const MODEL_REGISTRY: Record<ModelName, ModelEntry> = registry;

/** Raised when a model file is missing or does not match its pinned hash. */
export class VisionUnavailable extends Error {
  override name = 'VisionUnavailable';
}

/** Where model files live: OPENKYC_MODELS_DIR, or packages/vision/models next to this package. */
export function modelsDir(env: NodeJS.ProcessEnv = process.env): string {
  return env['OPENKYC_MODELS_DIR'] || fileURLToPath(new URL('../models', import.meta.url));
}

/** Reads a model file and checks it against its pinned SHA-256, so a swapped file never loads. */
export async function verifiedModel(name: ModelName): Promise<{ path: string; bytes: Buffer }> {
  const entry = MODEL_REGISTRY[name];
  const path = join(modelsDir(), entry.file);
  const bytes = await readFile(path).catch(() => {
    throw new VisionUnavailable(
      `Vision model ${name} is not installed at ${path}. Run \`pnpm models:fetch\`.`,
    );
  });
  if (createHash('sha256').update(bytes).digest('hex') !== entry.sha256) {
    throw new VisionUnavailable(`Vision model ${name} at ${path} does not match its pinned SHA-256.`);
  }
  return { path, bytes };
}
