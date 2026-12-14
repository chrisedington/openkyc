// Downloads the vision models listed in models.json into the models directory and verifies each
// against its pinned SHA-256. Files already present with the right hash are left alone.
// Usage: pnpm models:fetch   (OPENKYC_MODELS_DIR overrides the destination)
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { MODEL_REGISTRY, modelsDir } from '../src/models-registry.ts';

function sha256(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex');
}

const dir = modelsDir();
mkdirSync(dir, { recursive: true });

for (const [name, model] of Object.entries(MODEL_REGISTRY)) {
  const target = join(dir, model.file);
  if (existsSync(target) && sha256(readFileSync(target)) === model.sha256) {
    console.info(`${name}: present`);
    continue;
  }
  console.info(`${name}: downloading ${(model.bytes / 1_048_576).toFixed(1)} MB`);
  const res = await fetch(model.url);
  if (!res.ok) throw new Error(`${name}: download failed with HTTP ${res.status}`);
  const bytes = new Uint8Array(await res.arrayBuffer());
  const actual = sha256(bytes);
  if (actual !== model.sha256) {
    throw new Error(
      `${name}: SHA-256 mismatch. Expected ${model.sha256}, got ${actual}. Nothing was written.`,
    );
  }
  writeFileSync(`${target}.partial`, bytes);
  renameSync(`${target}.partial`, target);
  console.info(`${name}: verified`);
}
console.info(`Models ready in ${dir}`);
