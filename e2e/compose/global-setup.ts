import { writeFakeCamera } from '../fake-camera.ts';

// Unlike the main suite, nothing here is served from the local console build: the image has its own.
export default async function globalSetup(): Promise<void> {
  await writeFakeCamera();
}
