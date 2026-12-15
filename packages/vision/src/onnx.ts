import * as ort from 'onnxruntime-node';
import { ONNX_MODELS, verifiedModel, type OnnxModelName } from './models-registry.ts';

export { ort };

const sessions = new Map<OnnxModelName, Promise<ort.InferenceSession>>();

async function open(name: OnnxModelName): Promise<ort.InferenceSession> {
  const { bytes } = await verifiedModel(name);
  return ort.InferenceSession.create(bytes, {
    logSeverityLevel: 3,
    intraOpNumThreads: 2,
    executionProviders: ['cpu'],
  });
}

/** One verified session per model per process. A failed load is retried on the next call. */
export function session(name: OnnxModelName): Promise<ort.InferenceSession> {
  let pending = sessions.get(name);
  if (!pending) {
    pending = open(name);
    pending.catch(() => sessions.delete(name));
    sessions.set(name, pending);
  }
  return pending;
}

export async function warmUpFaceModels(): Promise<void> {
  await Promise.all(ONNX_MODELS.map((name) => session(name)));
}
