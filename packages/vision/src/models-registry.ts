import { fileURLToPath } from 'node:url';
import registry from '../models.json' with { type: 'json' };

export type ModelName = keyof typeof registry;

export interface ModelEntry {
  file: string;
  url: string;
  sha256: string;
  bytes: number;
  license: string;
  source: string;
}

export const MODEL_REGISTRY: Record<ModelName, ModelEntry> = registry;

/** Where model files live: OPENKYC_MODELS_DIR, or packages/vision/models next to this package. */
export function modelsDir(env: NodeJS.ProcessEnv = process.env): string {
  return env['OPENKYC_MODELS_DIR'] || fileURLToPath(new URL('../models', import.meta.url));
}
