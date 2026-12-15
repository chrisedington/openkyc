import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import * as ort from 'onnxruntime-node';
import { MODEL_REGISTRY, modelsDir, type ModelName } from './models-registry.ts';

export { ort };

/** Raised when a model file is missing or does not match its pinned hash. */
export class VisionUnavailable extends Error {
  override name = 'VisionUnavailable';
}

const sessions = new Map<ModelName, Promise<ort.InferenceSession>>();

async function open(name: ModelName): Promise<ort.InferenceSession> {
  const entry = MODEL_REGISTRY[name];
  const path = join(modelsDir(), entry.file);
  const bytes = await readFile(path).catch(() => {
    throw new VisionUnavailable(
      `Vision model ${name} is not installed at ${path}. Run \`pnpm models:fetch\`.`,
    );
  });
  const actual = createHash('sha256').update(bytes).digest('hex');
  if (actual !== entry.sha256) {
    throw new VisionUnavailable(`Vision model ${name} at ${path} does not match its pinned SHA-256.`);
  }
  return ort.InferenceSession.create(bytes, {
    logSeverityLevel: 3,
    intraOpNumThreads: 2,
    executionProviders: ['cpu'],
  });
}

/** One verified session per model per process. A failed load is retried on the next call. */
export function session(name: ModelName): Promise<ort.InferenceSession> {
  let pending = sessions.get(name);
  if (!pending) {
    pending = open(name);
    pending.catch(() => sessions.delete(name));
    sessions.set(name, pending);
  }
  return pending;
}

/** Loads every model now, so a misconfigured install fails at boot rather than on the first case. */
export async function warmUp(): Promise<void> {
  await Promise.all((Object.keys(MODEL_REGISTRY) as ModelName[]).map((name) => session(name)));
}
