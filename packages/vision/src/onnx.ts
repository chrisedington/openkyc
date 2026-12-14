import type { InferenceSession, Tensor } from 'onnxruntime-node';
import { ONNX_MODELS, VisionUnavailable, verifiedModel, type OnnxModelName } from './models-registry.ts';

type OnnxRuntime = typeof import('onnxruntime-node');
let runtime: Promise<OnnxRuntime> | undefined;

/**
 * Loads ONNX Runtime with its telemetry off, or not at all. Its Linux and macOS builds send usage
 * telemetry to Microsoft unless ORT_DISABLE_TELEMETRY=1 is in the environment when the library
 * loads; a verification server must send nothing it was not configured to. Node passes a change
 * to `process.env` on to native code, so under Node the switch is set here. Bun does not: there
 * it must be set before the process starts (the Docker image and the package scripts do), and
 * without it the face models stay off, so checks that need them go to a person.
 */
function onnxRuntime(): Promise<OnnxRuntime> {
  if (!runtime) {
    if (process.env['ORT_DISABLE_TELEMETRY'] !== '1') {
      if (process.versions['bun']) {
        return Promise.reject(
          new VisionUnavailable(
            'Face models are off: set ORT_DISABLE_TELEMETRY=1 in the environment before starting, so ONNX Runtime sends no telemetry.',
          ),
        );
      }
      process.env['ORT_DISABLE_TELEMETRY'] = '1';
    }
    runtime = import('onnxruntime-node');
  }
  return runtime;
}

const sessions = new Map<OnnxModelName, Promise<InferenceSession>>();

async function open(name: OnnxModelName): Promise<InferenceSession> {
  const [ort, { bytes }] = await Promise.all([onnxRuntime(), verifiedModel(name)]);
  return ort.InferenceSession.create(bytes, {
    logSeverityLevel: 3,
    intraOpNumThreads: 2,
    executionProviders: ['cpu'],
  });
}

/** One verified session per model per process. A failed load is retried on the next call. */
export function session(name: OnnxModelName): Promise<InferenceSession> {
  let pending = sessions.get(name);
  if (!pending) {
    pending = open(name);
    pending.catch(() => sessions.delete(name));
    sessions.set(name, pending);
  }
  return pending;
}

/** A float32 input tensor for one of the models. */
export async function floatTensor(data: Float32Array, dims: readonly number[]): Promise<Tensor> {
  const ort = await onnxRuntime();
  return new ort.Tensor('float32', data, dims);
}

export async function warmUpFaceModels(): Promise<void> {
  await Promise.all(ONNX_MODELS.map((name) => session(name)));
}
