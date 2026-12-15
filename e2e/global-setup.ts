import { assertConsoleBuildCurrent } from './console-build.ts';
import { writeFakeCamera } from './fake-camera.ts';

export default async function globalSetup(): Promise<void> {
  assertConsoleBuildCurrent();
  await writeFakeCamera();
}
